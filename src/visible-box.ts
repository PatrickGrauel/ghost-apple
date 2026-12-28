export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const width = (box: Box) => box.right - box.left;
const height = (box: Box) => box.bottom - box.top;

/**
 * Where a field appears to be. Some sites draw the border on an element around
 * the input, and let the invisible input itself stick out of it on the right.
 * Takes the input's box and those of the elements around it, nearest first.
 */
export function visibleBox(input: Box, around: Box[]): Box {
  let best = input;
  for (const box of around) {
    if (box.right >= input.right - 2) break;
    const similar = width(box) >= width(input) * 0.8 && height(box) > 0 && height(box) <= height(input) * 2;
    if (similar && (best === input || box.right > best.right + 1)) best = box;
  }
  return best;
}
