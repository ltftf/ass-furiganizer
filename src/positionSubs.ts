import { Font } from "fontkit";
import {
  AxesArray,
  Chunk,
  Dialogue,
  Line,
  Lines,
  PositionCoors,
  VerticalPadding
} from "./types.js";
import { VideoSubs } from "./VideoSubs.js";
import { getUnicodeHex } from "./utils/string.js";
import { AppError } from "./customErrors.js";

let
  _font: Font,
  _resX: number,
  _resY: number,
  _ascent: number,
  _descent: number,
  _fontMetricHeight: number;

function verifyMetricValue(value: number, char: string, allowInfinity?: boolean) {
  if (typeof value !== "number" || (!allowInfinity && !Number.isFinite(value))) {
    throw (
      "could not determine some of the character metrics: " +
      `'${char}' (${getUnicodeHex(char)}). Please use another font`
    );
  }
  return value;
}

function positionSubs(subs: VideoSubs) {
  const params = subs.getParams().positioning;
  const styles = subs.getParams().styles;

  const textRatio = _fontMetricHeight / styles.text.fontsize;
  const furiganaRatio = _fontMetricHeight / styles.furigana.fontsize;

  function shiftChunk(
    chunk: Chunk,
    shiftBy: number,
    axis: keyof PositionCoors
  ): void {
    chunk.position.text[axis] += shiftBy;
    if (chunk.furigana) {
      chunk.position.furigana[axis] += shiftBy;
    }
  }
  function shiftDialogue(dialogue: Dialogue, px: number, axis: keyof PositionCoors) {
    for (const line of dialogue.lines) {
      for (const chunk of line) {
        shiftChunk(chunk, px, axis);
      }
    }
  }
  function shiftTillEndOfLine(px: number, startFromChunk: Chunk, line: Line) {
    for (let i = line.indexOf(startFromChunk); i < line.length; i++) {
      shiftChunk(line[i], px, "x");
    }
  }
  function shiftLine(px: number, line: Line) {
    shiftTillEndOfLine(px, line[0], line);
  }

  function lineHasFurigana(line: Line) {
    for (const chunk of line) {
      if (chunk.furigana) {
        return true;
      }
    }
    return false;
  }

  function getSidePadding(str: string, ratio: number) {
    const char = str[0];
    const left = verifyMetricValue(_font.layout(char).bbox.minX, char) / ratio;
    const lastChar = str[str.length - 1];
    const run = _font.layout(lastChar);
    const right = (
      verifyMetricValue(run.advanceWidth, lastChar) -
      verifyMetricValue(run.bbox.maxX, lastChar)
    ) / ratio;
    return { left, right };
  }
  function getLinePadding(line: Line) {
    const { left, right } = getSidePadding(
      line[0].text + line[line.length - 1].text,
      textRatio
    );
    const text: VerticalPadding = { top: Infinity, bottom: Infinity };
    for (const chunk of line) {
      for (const char of chunk.text) {
        const bbox = _font.layout(char).bbox;
        const top =
          (_ascent - verifyMetricValue(bbox.maxY, char, true))
          / textRatio;
        const bottom =
          (verifyMetricValue(bbox.minY, char, true) - _descent)
          / textRatio;
        if (top < text.top) {
          text.top = top;
        }
        if (bottom < text.bottom) {
          text.bottom = bottom;
        }
      }
    }
    let furi: VerticalPadding | null = null;
    if (lineHasFurigana(line)) {
      furi = { top: Infinity, bottom: Infinity };
      for (const chunk of line) {
        if (chunk.furigana) {
          for (const char of chunk.furigana) {
            const bbox = _font.layout(char).bbox;
            const top =
              (_ascent - verifyMetricValue(bbox.maxY, char, true))
              / furiganaRatio;
            const bottom =
              (verifyMetricValue(bbox.minY, char, true) - _descent)
              / furiganaRatio;
            if (top < furi.top) {
              furi.top = top;
            }
            if (bottom < furi.bottom) {
              furi.bottom = bottom;
            }
          }
        }
      }
    }
    return { left, right, text, furi };
  }

  function measureTextWidth(str: string, ratio: number): number {
    let width = 0;
    for (const char of str) {
      const run = _font.layout(char);
      width += verifyMetricValue(run.advanceWidth, char) / ratio;
    }
    return width;
  }

  function getLineWidth(line: Line) {
    const lastChunk = line[line.length - 1];
    const { left, right } = getSidePadding(line[0].text + lastChunk.text, textRatio);
    const start = line[0].position.text.x + left;
    const end =
      lastChunk.position.text.x
      + measureTextWidth(lastChunk.text, textRatio)
      - right;
    return end - start;
  }
  function getWidestLine(lines: Line[]) {
    let widestLine = lines[0];
    let maxWidth = 0;
    for (const line of lines) {
      const width = getLineWidth(line);
      if (width > maxWidth) {
        maxWidth = width;
        widestLine = line;
      }
    }
    return { line: widestLine, width: maxWidth };
  }
  function getDialogueHeight(lines: Lines): number {
    const topLine = lines[0];
    const bottomLine = lines[lines.length - 1];

    let top: number;
    const topLinePadding = getLinePadding(topLine);
    if (lineHasFurigana(topLine)) {
      top = topLine.find(chunk => chunk.furigana)!.position.furigana.y +
        topLinePadding.furi!.top;
    } else {
      top = topLine[0].position.text.y + topLinePadding.text.top;
    }

    const bottom = bottomLine[0].position.text.y +
      styles.text.fontsize -
      getLinePadding(bottomLine).text.bottom;

    return bottom - top;
  }

  if (params.align === "auto") {
    if ([1, 4, 7].includes(params.position)) {
      params.align = "start";
    } else if ([3, 6, 9].includes(params.position)) {
      params.align = "end";
    } else {
      params.align = "center";
    }
  }

  let box: typeof styles.opaque_box | undefined;
  if (styles.opaque_box?.enable) {
    box = styles.opaque_box;
    if (typeof box.padding === "number") {
      box.padding = [box.padding, box.padding];
    }
  }

  const dialogues = subs.getDialogues();

  for (const dialogue of dialogues) {
    const lines = dialogue.lines;

    /**
     * perform initial placement at the bottom left
     * corner aligned to the left border (start)
     */
    let yPos = _resY - styles.text.fontsize;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      const padding = getLinePadding(line);
      yPos += padding.text.bottom;
      let xPos = -padding.left;
      let furiganaAdded = false;
      for (const chunk of line) {
        chunk.position.text.x = xPos;
        chunk.position.text.y = yPos;
        const textWidth = measureTextWidth(chunk.text, textRatio);
        if (chunk.furigana) {
          furiganaAdded = true;
          const {
            left: textLeftPad,
            right: textRightPad
          } = getSidePadding(chunk.text, textRatio);
          const {
            left: furiganaLeftPad,
            right: furiganaRightPad
          } = getSidePadding(chunk.furigana, furiganaRatio);
          const furiganaWidth =
            measureTextWidth(chunk.furigana, furiganaRatio)
            - furiganaLeftPad
            - furiganaRightPad;
          chunk.position.furigana.x = xPos
            + textLeftPad
            - furiganaLeftPad
            + (
              textWidth
              - textLeftPad
              - textRightPad
              - furiganaWidth
            ) / 2;
          chunk.position.furigana.y = yPos - styles.furigana.fontsize -
            params.furigana_offset + padding.text.top + padding.furi!.bottom;
        }
        xPos += textWidth;
      }
      yPos -= styles.text.fontsize + params.line_distance - padding.text.top;
      if (furiganaAdded) {
        yPos -= styles.furigana.fontsize + params.furigana_offset -
          padding.furi!.bottom - padding.furi!.top;
      }
    }

    /**
     * shift the overlapping dialogues
     */
    if (dialogue.onTopOf) {
      let shift = 0;
      for (const dialogueLines of dialogue.onTopOf) {
        shift += getDialogueHeight(dialogueLines) + params.line_distance;
      }
      shift *= [7, 8, 9].includes(params.position) ? 1 : -1;
      for (const lines of dialogue.lines) {
        for (const line of lines) {
          line.position.text.y += shift;
          if (line.furigana) {
            line.position.furigana.y += shift;
          }
        }
      }
    }

    /**
     * prevent furigana overlap
     */
    for (const line of lines) {
      for (let r = 0; r < line.length; r++) {
        const rightChunk = line[r];
        if (r > 0 && rightChunk.furigana) {
          for (let l = r - 1; l >= 0; l--) {
            const leftChunk = line[l];
            if (leftChunk.furigana) {
              const lWidth = measureTextWidth(leftChunk.furigana, furiganaRatio);
              const furiOverlap =
                leftChunk.position.furigana.x + lWidth - rightChunk.position.furigana.x;
              if (furiOverlap > 0) {
                shiftTillEndOfLine(furiOverlap, rightChunk, line);
              }
              break;
            }
          }
        }
      }
    }

    /**
     * align subs:
     * start:  all lines start where the widest line starts
     * end:    all lines end where widest line ends
     * center: lines are centered relative to the widest line
     * auto:   'center' for centered position, 'start' for left-side position,
     *         'end' for right-side position
     */
    if (params.align !== "start") {
      const widestLine = getWidestLine(lines);
      for (const line of lines) {
        if (line !== widestLine.line) {
          const diff = widestLine.width - getLineWidth(line);
          let shiftBy = diff;
          if (params.align === "center") {
            shiftBy /= 2;
          }
          shiftLine(shiftBy, line);
        }
      }
    }

    /**
     * position subs on the screen
     */
    if (params.position !== 1) {
      const { width } = getWidestLine(lines);
      const height = getDialogueHeight(lines);
      let shiftX = 0;
      let shiftY = 0;
      if ([3, 6, 9 /* by the right border */].includes(params.position)) {
        shiftX = _resX - width;
      } else if (
        ![4, 7].includes(params.position)
        /* not by the left border nor right (centered horizontally) */
      ) {
        shiftX = _resX / 2 - width / 2;
      }
      if ([7, 8, 9 /* by the top border */].includes(params.position)) {
        shiftY = -_resY + height;
      } else if (
        ![2, 3].includes(params.position)
        /* not by the bottom border nor top (centered vertically) */
      ) {
        shiftY = -_resY / 2 + height / 2;
      }
      shiftDialogue(dialogue, shiftX, "x");
      shiftDialogue(dialogue, shiftY, "y");
    }

    /**
     * add margin
     */
    if ([1, 4, 7].includes(params.position)) {
      shiftDialogue(dialogue, params.margin, "x");
    }
    if ([3, 6, 9].includes(params.position)) {
      shiftDialogue(dialogue, -params.margin, "x");
    }
    if ([7, 8, 9].includes(params.position)) {
      shiftDialogue(dialogue, params.margin, "y");
    }
    if ([1, 2, 3].includes(params.position)) {
      shiftDialogue(dialogue, -params.margin, "y");
    }

    /**
     * shift
     */
    if (params.shift) {
      const [x, y] = params.shift;
      shiftDialogue(dialogue, x, "x");
      shiftDialogue(dialogue, y, "y");
    }

    /**
     * generate opaque box
     */
    if (box) {
      const [paddingVertical, paddingHorizontal] = box.padding as AxesArray;

      const dialogueHeight = getDialogueHeight(lines);

      if (
        paddingVertical < -dialogueHeight / 2 ||
        paddingHorizontal < -getWidestLine(dialogue.lines) / 2
      ) {
        continue;
      }

      const topLinePadding = getLinePadding(dialogue.lines[0])
      const widestLine = getWidestLine(dialogue.lines);
      let x = widestLine.line[0].position.text.x + getLinePadding(widestLine.line).left;
      let w = 0;

      for (const line of dialogue.lines) {
        for (const chunk of line) {
          if (chunk.furigana) {
            const char = chunk.furigana[0];
            const furiX =
              chunk.position.furigana.x +
              verifyMetricValue(_font.layout(char).bbox.minX, char) / furiganaRatio;
            if (furiX < x) {
              w += x - furiX;
              x = furiX;
            }
            break;
          }
        }
      }

      const y = Math.round(
        dialogue.lines[0].reduce((a: number, c: Chunk) => {
          let y = c.position.text.y;
          if (c.furigana) {
            y = c.position.furigana.y;
          }
          if (y < a) {
            return y;
          }
          return a;
        }, Infinity) +
        (topLinePadding.furi?.top ?? topLinePadding.text.top) -
        paddingVertical
      );
      w += widestLine.width;

      for (const line of dialogue.lines) {
        for (let i = line.length - 1; i >= 0; i--) {
          const chunk = line[i];
          if (chunk.furigana) {
            const furiEndX =
              chunk.position.furigana.x
              + measureTextWidth(chunk.furigana, furiganaRatio)
              - getSidePadding(chunk.furigana, furiganaRatio).right;
            const currentRightBorderPos = x + w;
            if (furiEndX > currentRightBorderPos) {
              w += furiEndX - currentRightBorderPos;
            }
            break;
          }
        }
      }
      x -= paddingHorizontal;
      w += paddingHorizontal * 2;
      x = Math.round(x);
      w = Math.round(w);

      const h = Math.round(dialogueHeight + paddingVertical * 2);

      if (box.border_radius > 0) {
        let r = box.border_radius;
        const maxRadius = h / 2;
        if (r > maxRadius) {
          r = maxRadius;
        }
        r = Math.round(r);
        dialogue.opaqueBox =
          `m ${x + r} ${y} ` +
          `l ${x + w - r} ${y} ` +
          `b ${x + w} ${y} ${x + w} ${y + r} ${x + w} ${y + r} ` +
          `l ${x + w} ${y + h - r} ` +
          `b ${x + w} ${y + h} ${x + w - r} ${y + h} ${x + w - r} ${y + h} ` +
          `l ${x + r} ${y + h} ` +
          `b ${x} ${y + h} ${x} ${y + h - r} ${x} ${y + h - r} ` +
          `l ${x} ${y + r} ` +
          `b ${x} ${y} ${x + r} ${y} ${x + r} ${y}`;
      } else {
        dialogue.opaqueBox =
          `m ${x} ${y} ` +
          `l ${x + w} ${y} ${x + w} ${y + h} ${x} ${y + h} ${x} ${y}`;
      }
    }
  }
}

export function processSubs(
  subs: VideoSubs,
  font: Font,
  resX: number,
  resY: number,
) {
  _font = font;
  _resX = resX;
  _resY = resY;
  _ascent = Number.isFinite(font["OS/2"].winAscent)
    ? font["OS/2"].winAscent
    : font.ascent;
  _descent = Number.isFinite(font["OS/2"].winDescent)
    ? -font["OS/2"].winDescent
    : font.descent;
  if (!Number.isFinite(_ascent) || !Number.isFinite(_descent)) {
    throw new AppError(
      "could not determine the ascent and descent of the font. " +
      "Please use another font"
    );
  }
  _fontMetricHeight = _ascent - _descent;
  /**
   * normally font size includes the top and bottom padding but those are going
   * to be stripped and handled by line_distance and furigana_offset instead,
   * so the font size will be adjusted here to match the fontsize value from the config
   */
  const charSizes: number[] = subs.getCharset().split("")
    .map(char => font.layout(char).bbox.height)
    .filter(n => Number.isFinite(n));
  if (!charSizes.length) {
    throw "could not determine some of the font metrics";
  }
  let charSizeAvg = charSizes.reduce((sum, n) => sum + n, 0) / charSizes.length;
  // exclude outliers
  const deviation = (n: number) => Math.abs((n - charSizeAvg) / charSizeAvg);
  charSizes.sort((a, b) => deviation(a) - deviation(b));
  const includeValuesCount = Math.ceil(charSizes.length * 0.8);
  charSizeAvg = charSizes
    .slice(0, includeValuesCount)
    .reduce((sum, n) => sum + n, 0) / includeValuesCount;

  const percentDiff = (_fontMetricHeight - charSizeAvg) / charSizeAvg;
  const styles = subs.getParams().styles;
  styles.text.fontsize *= 1 + percentDiff;
  styles.furigana.fontsize *= 1 + percentDiff;

  subs.splitByPosition();
  for (const subsInstance of VideoSubs.getInstances()) {
    positionSubs(subsInstance);
  }
}