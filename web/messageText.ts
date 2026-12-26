export const textLimit = 12_000;
const whitespace = /\p{White_Space}/u;

// Match Go's strings.TrimSpace and rune count. HTML maxlength measures
// UTF-16 units instead, silently cutting a paste full of non-BMP characters.
export function messageBody(value: string) {
  let start = 0,
    end = value.length;
  while (start < end && whitespace.test(value[start])) start++;
  while (end > start && whitespace.test(value[end - 1])) end--;
  return value.slice(start, end);
}
export function symbolCount(text: string) {
  let count = 0;
  for (const _ of text) count++;
  return count;
}
export function textDocument(text: string) {
  const now = new Date();
  const pad = (v: number) => String(v).padStart(2, "0");
  const day = [now.getDate(), now.getMonth() + 1, now.getFullYear()]
    .map(pad)
    .join(".");
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()]
    .map(pad)
    .join("-");
  return new File([text], "Текст " + day + " " + time + ".txt", {
    type: "text/plain;charset=utf-8",
  });
}
