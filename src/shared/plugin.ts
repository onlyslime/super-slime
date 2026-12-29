/** Pure data definitions cross the IPC boundary. Implementations stay in a worker. */
export type Category = 'pdf' | 'image' | 'video' | 'audio' | 'document' | 'file' | 'dev' | 'system' | 'science' | 'other'
export type Value = string | number | boolean
export type Options = Record<string, Value>
export interface Field {
  key: string
  label: string
  type: 'text' | 'textarea' | 'number' | 'select' | 'checkbox' | 'color' | 'file' | 'folder'
  default?: Value
  placeholder?: string
  hint?: string
  min?: number
  max?: number
  step?: number
  required?: boolean
  choices?: { label: string; value: string }[]
  showIf?: { key: string; value: Value | Value[] }
  extensions?: string[]
}
export interface Tool {
  /** e.g. image.resize */
  id: string
  name: string
  category: Category
  description: string
  /** Lucide icon in PascalCase */
  icon: string
  keywords?: string[]
  version?: string
  /** May run in a local WebView2 worker if the desktop runtime is absent. */
  quick?: boolean
  /** Optional built-in workspace with a live view. Other tools use the metadata-driven form. */
  view?: 'monitor' | 'clipboard'
  /** files accepts one or many files unless maxFiles is given. text is typed/pasted. */
  input: 'files' | 'folder' | 'paths' | 'text' | 'none'
  /** Lowercase, without dots. Undefined or [] means all. */
  extensions?: string[]
  minFiles?: number
  maxFiles?: number
  placeholder?: string
  sample?: string
  fields?: Field[]
  /** IDs of external dependencies */
  engines?: string[]
  /** Files are allocated by ctx.output. Text/table result has no output directory. */
  output: 'files' | 'text' | 'table' | 'chart' | 'markdown' | 'html' | 'image' | 'diff'
  /** Optional output extensions for workflow compatibility, no dots. */
  produces?: string[]
  /** A directory result can feed path and folder tools, never a file decoder. */
  producesDirectories?: boolean
  hint?: string
}
export interface Result {
  files?: string[]
  /** Optional display data, only returned to the active session. */
  fileSizes?: (number|null)[]
  previewSize?: {width:number;height:number}
  text?: string
  summary?: string
  table?: { columns: string[]; rows: (string | number | boolean | null)[][] }
  chart?: { type: 'line' | 'bar' | 'scatter'; labels: string[]; series: { name: string; values: number[] }[] }
  /** data URL for local image display */
  image?: string
  /** Markdown or HTML rendered with sanitization */
  markdown?: string
  html?: string
  diff?: { kind: 'add' | 'remove' | 'same'; value: string }[]
  /** Formula source and typeset markup, sanitized again before presentation. */
  latex?: string
  formulaMarkup?: string
}
export interface ExecOptions { cwd?: string; timeout?: number; maxBuffer?: number; onLine?: (line: string) => void }
export interface Context {
  files: string[]
  text: string
  options: Options
  signal: AbortSignal
  /** App-owned scratch directory, removed after the task */
  tempDir: string
  /** Creates a unique, safe path under the output directory. Pass a basename including extension. */
  output(name: string): string
  /** 0..1 */
  progress(fraction: number, message?: string): void
  log(message: string): void
  /** Absolute registered engine path. Throws if unavailable. */
  engine(id: string): string
  /** Spawn a registered engine by ID without a shell. Rejects on non-zero exit. */
  exec(id: string, args: string[], options?: ExecOptions): Promise<{ stdout: string; stderr: string }>
}
export interface Plugin extends Tool {
  run(ctx: Context): Promise<Result> | Result
}
