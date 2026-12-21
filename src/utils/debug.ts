import { secondsToTime } from "../time.js";
import { Dialogue, Lines } from "../types.js";

const mapLines = (lines: Lines): string => lines.map(l => l.map(c => c.text).join("")).join(" ↵ ");

export function printDialogueTimed(dialogue: Dialogue) {
  const text = mapLines(dialogue.lines);
  console.log(`${secondsToTime(dialogue.startSeconds)} - ${secondsToTime(dialogue.endSeconds)}: ${text}`);
}

export function printLines(lines: Lines) {
  console.log(
    mapLines(lines) +
    ` (y: ${JSON.stringify(lines.map(line => Math.round(line[0].position.text.y)))})`
  );
}