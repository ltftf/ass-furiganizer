import { Dialogue as SrtDialogue } from "@ltftf/srt-parser-2";
import Kuroshiro from "kuroshiro";
import KuromojiAnalyzer from "kuroshiro-analyzer-kuromoji";
import MecabAnalyzer from "kuroshiro-analyzer-mecab";
import { Chunk, Dialogue, Line } from "./types.js";
import { NodeType, parse } from "node-html-parser";
import { shiftTime } from "./time.js";

let _kuroshiro: any;
try {
  _kuroshiro = new Kuroshiro.default();
} catch {
  _kuroshiro = new Kuroshiro();
}

let _analyzer: string;
let _inited = false;

export function setAnalyzer(analyzer: string) {
  _analyzer = analyzer;
}

const getNewPositionObj = () => ({
  text: { x: 0, y: 0 },
  furigana: { x: 0, y: 0 },
});

export async function furiganize(srt: SrtDialogue[]): Promise<Dialogue[]> {
  if (!_inited) {
    await _kuroshiro.init(
      _analyzer === "mecab" ? new MecabAnalyzer() : new KuromojiAnalyzer()
    );
    _inited = true;
  }
  const dialogues: Dialogue[] = [];
  for (const srtBlock of srt) {
    let startSeconds = shiftTime(srtBlock.startSeconds);
    const endSeconds = shiftTime(srtBlock.endSeconds);
    if (startSeconds < 0 && endSeconds < 0) {
      continue;
    }
    if (startSeconds < 0) {
      startSeconds = 0;
    }
    const dialogue: Dialogue = {
      startSeconds,
      endSeconds,
      lines: [],
      opaqueBox: "",
      position: srtBlock.position,
    };
    for (const srtLine of srtBlock.lines) {
      const line: Line = [];
      const result = await _kuroshiro.convert(srtLine, {
        to: "hiragana",
        mode: "furigana",
        delimiter_start: "[furigana_start]",
        delimiter_end: "[furigana_end]",
      });
      const html = parse(result);
      for (const element of html.childNodes) {
        if (element.nodeType === NodeType.TEXT_NODE) {
          line.push({
            text: element.innerText,
            furigana: "",
            position: getNewPositionObj(),
          });
        } else if (
          element.nodeType === NodeType.ELEMENT_NODE &&
          element.rawTagName === "ruby"
        ) {
          const [, text, furigana] = element.innerText.match(
            /^(.+)\[furigana_start\](.+)\[furigana_end\]$/
          )!;
          line.push({
            text,
            furigana,
            position: getNewPositionObj(),
          });
        }
      }
      /**
       * split chunks containing spaces into multiple chunks due to
       * possible incorrect width measurement of these strings
       */
      for (let i = line.length - 1; i >= 0; i--) {
        const chunk = line[i];
        if (!chunk.furigana && chunk.text.includes(" ")) {
          const insert: Chunk[] = [];
          for (const text of chunk.text.match(/(?: |[^ ]+)/g)!) {
            insert.push({ text, furigana: "", position: getNewPositionObj() });
          }
          line.splice(i, 1, ...insert);
        }
      }
      dialogue.lines.push(line);
    }
    dialogues.push(dialogue);
  }
  return dialogues;
}
