/** Puts text on the device's clipboard. */
export interface TextClipboard {
  write(text: string): Promise<void>;
}
