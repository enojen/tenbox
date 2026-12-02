export function log(text: string): void {
  process.stderr.write(text.endsWith("\n") ? text : `${text}\n`);
}
