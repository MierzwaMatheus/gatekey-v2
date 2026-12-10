interface ImportMeta {
  readonly glob: (pattern: string | string[]) => Record<string, () => Promise<unknown>>;
}
