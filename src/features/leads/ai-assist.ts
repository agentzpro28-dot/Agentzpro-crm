// What the two AI buttons answer: "Summarise" on a call note and "Fill the form with AI" on the "+" form.
export const AI_MESSAGE_MAX_LENGTH = 2000;

export interface NoteSummary {
  keyPoints: string[];
  /** One of TASK_TITLE_PRESETS, or null when the note has no next step. */
  title: string | null;
  /** On the company clock; null when the note does not say. */
  dueDate: string | null;
  dueTime: string | null;
}

export interface LeadFill {
  leadName: string | null;
  phone: string | null;
  /** The message holds more than one phone number; `phone` is the first. */
  morePhones: boolean;
  projectName: string | null;
  need: string | null;
  budgetFrom: number | null;
  budgetTo: number | null;
}
