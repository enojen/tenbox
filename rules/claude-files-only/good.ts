declare const claudeFiles: {
  find(schema: unknown, file: string): Promise<unknown>;
};
declare const files: { list(dir: string): Promise<string[]> };

export async function samples(file: string): Promise<unknown> {
  const names = await files.list(file);
  return claudeFiles.find(names, file);
}
