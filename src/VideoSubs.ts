import { fromSrt, type Dialogue as SrtDialogue } from "@ltftf/srt-parser-2";
import { Blueprint, BpChunk, BpLine, ConfigParams, Dialogue, Line, Lines } from "./types.js";
import { furiganize } from "./kuroshiro.js";
import { readFile } from "fs/promises";
import json5 from "json5";
import { EOL } from "os";
import { secondsToTime, shiftTime, timeToSeconds } from "./time.js";
import chalk from "chalk";
import { removeDuplicates } from "./utils/string.js";
import { info, warning } from "./log.js";

export class VideoSubs {
  private dialogues: Dialogue[] = [];
  private params!: ConfigParams;
  private static instances: VideoSubs[] = [];

  public getDialogues() {
    return this.dialogues;
  }
  public getParams() {
    return this.params;
  }
  public static getInstances() {
    return this.instances;
  }

  private handleDialogueOverlap() {
    const getLines = (dialogues: Dialogue[]): Lines[] => dialogues.map(d => d.lines);
    const getEndSeconds = (dialogue: Dialogue) => dialogue.originalEndSeconds ?? dialogue.endSeconds;

    const additionalDialogues: Dialogue[] = [];
    for (let i = 0; i < this.dialogues.length; i++) {
      const dialogue = this.dialogues[i];
      const belowDialogues: Dialogue[] = [];
      for (let j = 0; j < i; j++) {
        const prevDialogue = this.dialogues[j];
        if (dialogue.startSeconds < getEndSeconds(prevDialogue)) {
          belowDialogues.push(prevDialogue);
        }
      }
      if (!belowDialogues.length) {
        continue;
      }

      belowDialogues.sort((a: Dialogue, b: Dialogue) => getEndSeconds(a) - getEndSeconds(b));
      let currentPart = dialogue;
      currentPart.onTopOf = getLines(belowDialogues);
      while (belowDialogues.length) {
        const endingSoon: Dialogue[] = [];
        let time!: number;
        for (const d of belowDialogues) {
          if (!endingSoon.length) {
            endingSoon.push(d);
            time = getEndSeconds(d);
          } else {
            if (getEndSeconds(d) === time) {
              endingSoon.push(d);
            } else {
              break;
            }
          }
        }
        if (currentPart.endSeconds > time) {
          const nextPart = structuredClone(currentPart);

          currentPart.originalEndSeconds = currentPart.endSeconds;
          currentPart.endSeconds = time;
          nextPart.startSeconds = time;

          belowDialogues.splice(0, endingSoon.length);
          nextPart.onTopOf = getLines(belowDialogues);

          additionalDialogues.push(nextPart);
          currentPart = nextPart;
        } else {
          belowDialogues.splice(0, endingSoon.length);
        }
      }
    }
    for (const d of additionalDialogues) {
      for (let i = this.dialogues.length - 1; i >= 0; i--) {
        if (d.startSeconds >= this.dialogues[i].startSeconds) {
          this.dialogues.splice(i + 1, 0, d);
          break;
        }
      }
    }
  }

  public splitByPosition() {
    const positions: number[] = [this.params.positioning.position];
    for (const dialogue of this.dialogues) {
      if (dialogue.position && !positions.includes(dialogue.position)) {
        positions.push(dialogue.position);
      }
    }
    for (const position of positions) {
      const instance = new VideoSubs();
      for (const dialogue of this.dialogues) {
        if (
          !dialogue.position && position === this.params.positioning.position ||
          dialogue.position === position
        ) {
          instance.dialogues.push(dialogue);
        }
      }
      instance.handleDialogueOverlap();
      const params = structuredClone(this.params);
      params.positioning.position = position;
      instance.params = params;
      VideoSubs.instances.push(instance);
    }
  }

  public async createFromInputFile(
    inputFile: string,
    params: ConfigParams,
    charSupported: (char: string) => boolean,
    getUnsupportedCharsListStr: (unsupported: string[]) => string,
  ) {
    this.params = params;
    const data = await readFile(inputFile, "utf-8");
    if (inputFile.endsWith(".srt")) {
      await this.parseSrt(data, params, charSupported, getUnsupportedCharsListStr);
    } else {
      this.parseBlueprint(data);
    }
  }

  private async parseSrt(
    data: string,
    params: ConfigParams,
    charSupported: (char: string) => boolean,
    getUnsupportedCharsListStr: (unsupported: string[]) => string,
  ) {
    info("parsing the SRT file...");
    const parsedSrt = fromSrt(data);
    if (!parsedSrt.length) {
      throw "found no subtitles in the SRT file";
    }

    info("stripping any HTML styling tags...");
    for (const dialogue of parsedSrt) {
      const lines = dialogue.lines;
      for (let i = 0; i < lines.length; i++) {
        lines[i] = lines[i].replace(/<\/?(?:b|i|u|s|font[^>]*)>/g, "");
      }
    }

    if (params.substitute.text.length) {
      info("substitute.text: replacing characters...");
      for (const dialogue of parsedSrt) {
        const lines = dialogue.lines;
        for (let i = 0; i < lines.length; i++) {
          for (const [find, replace] of params.substitute.text) {
            if (find.startsWith("U+")) {
              lines[i] = lines[i].replace(
                new RegExp(`\\u{${find.replace("U+", "")}}`, "ug"),
                replace
              );
            } else {
              lines[i] = lines[i].replace(new RegExp(find, "g"), replace);
            }
          }
        }
      }
    }

    if (params.substitute.remove_unsupported_chars) {
      info("remove_unsupported_chars: removing characters...");
      let removedUnsupportedChars: string = "";
      for (const dialogue of parsedSrt) {
        const lines = dialogue.lines;
        for (let i = 0; i < lines.length; i++) {
          const lineChars = lines[i].split("");
          for (let i = lineChars.length - 1; i >= 0; i--) {
            const char = lineChars[i];
            if (!charSupported(char)) {
              lineChars.splice(i, 1);
              removedUnsupportedChars += char;
            }
          }
          lines[i] = lineChars.join("");
        }
      }
      if (removedUnsupportedChars) {
        const chars = removeDuplicates(removedUnsupportedChars);
        warning(
          `remove_unsupported_chars: removed ${chars.length} ` +
          `character${chars.length > 1 ? "s" : ""} that ${chars.length === 1 ? "is" : "are"} ` +
          "unsupported by the font: " + getUnsupportedCharsListStr(chars.split(""))
        );
      }
    }

    info("stripping side spaces, empty lines and dialogues...");
    for (let d = parsedSrt.length - 1; d >= 0; d--) {
      const lines = parsedSrt[d].lines;
      for (let l = lines.length - 1; l >= 0; l--) {
        lines[l] = lines[l].trim();
        if (!lines[l]) {
          lines.splice(l, 1);
        }
      }
      if (!lines.length) {
        parsedSrt.splice(d, 1);
      }
    }
    if (!parsedSrt.length) {
      throw "no subtitles to process";
    }
    parsedSrt.sort((a: SrtDialogue, b: SrtDialogue) => a.startSeconds - b.startSeconds);

    info("generating furigana...");
    this.dialogues = await furiganize(parsedSrt);

    if (params.substitute.furigana.length) {
      info("substitute.furigana: replacing furigana words...");
      for (const dialogue of this.dialogues) {
        for (const line of dialogue.lines) {
          for (const chunk of line) {
            chunk.furigana = chunk.furigana.trim();
            for (const [find, replace] of params.substitute.furigana) {
              if (chunk.furigana && chunk.furigana === find) {
                chunk.furigana = replace;
              }
            }
          }
        }
      }
    }

    if (
      params.miscellaneous.remove_inline_furigana ||
      params.miscellaneous.use_inline_furigana
    ) {
      info("handling inline furigana...");
      const useInlineFuriganaLines: string[] = [];
      for (const dialogue of this.dialogues) {
        for (const line of dialogue.lines) {
          for (let i = 0; i < line.length - 1; i++) {
            const chunk = line[i];
            const furigana = chunk.furigana;
            if (furigana) {
              const chunkNext = line[i + 1];
              if (params.miscellaneous.remove_inline_furigana) {
                chunkNext.text = chunkNext.text.replace(
                  new RegExp(`^\\s*[(（]\\s*${furigana}\\s*[)）]`),
                  ""
                );
              }
              if (params.miscellaneous.use_inline_furigana) {
                const inlineFurigana = chunkNext.text.match(/^\(([^)]+)\)/);
                if (inlineFurigana) {
                  useInlineFuriganaLines.push(`${secondsToTime(dialogue.startSeconds)}: ` + line
                    .map(chunk => chunk.text)
                    .join("")
                    .replace(
                      chunk.text + inlineFurigana[0],
                      chalk.level ? chalk.red("$&") : " < $& > "
                    )
                  );
                  chunk.furigana = inlineFurigana[1];
                  chunkNext.text = chunkNext.text.replace(inlineFurigana[0], "");
                }
              }
            }
          }
        }
      }
      if (useInlineFuriganaLines.length) {
        info("use_inline_furigana: applying changes to these lines:", true);
        for (const line of useInlineFuriganaLines) {
          console.log(` • ${line}`);
        }
      }
    }

    info("checking for some limitations...");
    for (let i = 0; i < this.dialogues.length - 1; i++) {
      const dialogue = this.dialogues[i];
      const dialogueNext = this.dialogues[i + 1];
      if (dialogueNext.startSeconds < dialogue.endSeconds) {
        const dialogueCount = i + 2;
        if ([4, 5, 6].includes(params.positioning.position)) {
          throw (
            `found dialogue overlap at dialogue ${dialogueCount}. Can't handle ` +
            "overlapping when the subtitles are centered vertically. Use any " +
            "'position' other than 4, 5 or 6 with 'shift' instead"
          );
        }
        if (params.styles.opaque_box?.enable) {
          throw (
            `found dialogue overlap at dialogue ${dialogueCount}. Can't draw ` +
            "opaque box with overlapping dialogues"
          );
        }
      }
    }
  }

  private parseBlueprint(data: string) {
    info("parsing the blueprint...");
    let split = data.split(
      /Dialogue \d+ \((\d{1,3}:\d{2}:\d{2}\.\d{2} - \d{1,3}:\d{2}:\d{2}\.\d{2})\)(?: \[position: (\d)\])?:/
    );
    const leadingText = split[0];
    const incorrectFormatting = (line: number) => `incorrect formatting at line ${line}`;
    if (leadingText.trim()) {
      const lineCount = (str: string) => str.split(/\r?\n/).length;
      throw incorrectFormatting(lineCount(leadingText) - lineCount(leadingText.trimStart()) + 1);
    }
    split = split.slice(1);
    let json = "{";
    for (let i = 0; i < split.length; i += 3) {
      const time = split[i];
      const position = split[i + 1];
      const data = split[i + 2];
      let dialogueKey = time;
      if (position && position !== "0") {
        dialogueKey += " - " + position;
      }
      json += "'" + dialogueKey + "':";
      json += "[" + data + "],";
    }
    json += "}";
    let subs: Blueprint;
    try {
      subs = json5.parse(json);
    } catch (e: any) {
      if (e.lineNumber) {
        throw incorrectFormatting(e.lineNumber);
      } else {
        throw e.message;
      }
    }
    const keys = Object.keys(subs);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const [startTime, endTime, position] = key.split(" - ");
      const dialogue: Dialogue = {
        startSeconds: shiftTime(timeToSeconds(startTime)),
        endSeconds: shiftTime(timeToSeconds(endTime)),
        lines: [],
        opaqueBox: "",
        position: position ? parseInt(position) : undefined,
      }
      const lines = subs[key];
      if (
        !lines ||
        !Array.isArray(lines) ||
        !lines.length ||
        !lines.every(line => Array.isArray(line) && line.length && line.every(chunk => {
          if (typeof chunk !== "object" || chunk === null || Array.isArray(chunk)) {
            return false;
          }
          const keys = Object.keys(chunk);
          return (
            keys.length === 2 &&
            keys.includes("text") &&
            keys.includes("furigana") &&
            Object.values(chunk).every(val => typeof val === "string")
          );
        }))
      ) {
        throw (
          `Dialogue ${i + 1}: incorrect structure. Expected one or more arrays ` +
          "containing objects with a 'text': <string> and 'furigana': <string> fields"
        );
      }
      for (const line of lines) {
        const nextLine: Line = [];
        for (const chunk of line) {
          nextLine.push({
            ...chunk,
            position: {
              text: { x: 0, y: 0 },
              furigana: { x: 0, y: 0 }
            }
          });
        }
        dialogue.lines.push(nextLine);
      }
      this.dialogues.push(dialogue);
    }
  }

  public generateBlueprint(): string {
    let bp = "";
    for (let i = 0; i < this.dialogues.length; i++) {
      const dialogue = this.dialogues[i];
      let dialogueHeader = `Dialogue ${i + 1} (${secondsToTime(dialogue.startSeconds)} - ${secondsToTime(dialogue.endSeconds)})`;
      if (dialogue.position) {
        dialogueHeader += ` [position: ${dialogue.position}]`;
      }
      dialogueHeader += ":";
      const lines: BpLine[] = [];
      for (const line of dialogue.lines) {
        const chunks: BpChunk[] = [];
        for (const chunk of line) {
          const { text, furigana } = chunk;
          chunks.push({ text, furigana });
        }
        lines.push(chunks);
      }
      bp += EOL + dialogueHeader + EOL;
      for (let i = 0; i < lines.length; i++) {
        bp += json5.stringify(lines[i], null, 2) + "," + EOL;
      }
    }
    bp = bp.replace(/^\s+text: '.*$/gm, " ".repeat(4) + "$&");
    return "\ufeff" + bp.trim();
  }

  public getCharset(textOnly?: boolean) {
    let chars = "";
    for (const dialogue of this.dialogues) {
      const { lines } = dialogue;
      for (const line of lines) {
        for (const chunk of line) {
          const str = chunk.text + (textOnly ? "" : chunk.furigana);
          for (const char of str) {
            chars += char;
          }
        }
      }
    }
    return removeDuplicates(chars);
  }
}
