/** What a script said: an alert of its own, or the error it stopped at. */
export interface OutputLine {
  kind: 'alert' | 'error';
  text: string;
}
