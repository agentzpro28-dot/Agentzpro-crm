// Single source of truth for the lead triage vocabulary shared by the client UI,
// the API route validators, and the query service. Keep in sync with the
// `lead_data.status` / `lead_data.label` check constraints in supabase/migrations.
export const LEAD_STATUSES = [
  "New Lead",
  "Not reachable",
  "Working",
  "Closed",
  "Archived",
  "Sale",
  "Site visit done",
  "Next project",
  "Site visit pending",
  "Final call",
  "Didn't pick the call",
  "Details send via WhatsApp",
  "Disqualified",
  // Appended last on purpose, so existing statuses keep their positions.
  "Asking Time for Taking Decision",
  "WhatsApp Done",
] as const;

/** The labels a person can choose. */
export const LEAD_LABELS = ["Hot", "Warm", "Cold", "Not Interested"] as const;
/**
 * Every label a lead can show, and filter by: a new lead is Unlabelled until AI scores it or a person picks a label
 * (supabase/migrations/20261231200000_unlabelled_leads.sql). Never offer Unlabelled as a choice: the database refuses it.
 */
export const SHOWN_LEAD_LABELS = [...LEAD_LABELS, "Unlabelled"] as const;

/** The most leads one bulk delete takes: the selection is cleared on every load, so it never exceeds one page (100 rows). */
export const MAX_BULK_DELETE_LEADS = 100;

export type LeadStatus = (typeof LEAD_STATUSES)[number];
export type LeadLabel = (typeof LEAD_LABELS)[number];
export type ShownLeadLabel = (typeof SHOWN_LEAD_LABELS)[number];

// Statuses that end a lead's pipeline. A lead in one of these needs no follow-up, so the leads table hides
// its "no open task" marker, and moving a lead into one offers to cancel its open task. UI-only rule.
export const FINAL_LEAD_STATUSES = ["Sale", "Closed", "Disqualified", "Archived"] as const satisfies readonly LeadStatus[];

export function isFinalLeadStatus(status: LeadStatus): boolean {
  return (FINAL_LEAD_STATUSES as readonly LeadStatus[]).includes(status);
}

// Colours every status in the leads table, the drawer's status banner and the dashboard's "Leads by status"
// bars, so a telecaller spots a lead's stage at a glance. Single source of truth for all three:
// `satisfies Record<LeadStatus, ...>` means a status added to LEAD_STATUSES without a colour here fails the
// build. UI-only rule.
export const STATUS_HIGHLIGHTS = {
  "New Lead": "maroon",
  "Not reachable": "yellow",
  Working: "pink",
  Closed: "gray",
  Archived: "maroon",
  Sale: "pink",
  "Site visit done": "green",
  "Next project": "pink",
  "Site visit pending": "golden",
  "Final call": "maroon",
  "Didn't pick the call": "pink",
  "Details send via WhatsApp": "green",
  Disqualified: "red",
  "Asking Time for Taking Decision": "blue",
  "WhatsApp Done": "green",
} as const satisfies Record<LeadStatus, string>;

export type StatusHighlight = (typeof STATUS_HIGHLIGHTS)[keyof typeof STATUS_HIGHLIGHTS];

export function statusHighlight(status: LeadStatus): StatusHighlight {
  return STATUS_HIGHLIGHTS[status];
}

// The status every lead starts with. While a lead is still on it nobody has recorded the outcome of a first
// call, so the follow-up task cannot be created yet: the telecaller updates the status first (step 1), then
// adds the task (step 2), then the note (step 3). The server enforces this; the drawer shows it.
export const INITIAL_LEAD_STATUS = "New Lead" satisfies LeadStatus;

export function isTaskCreationLocked(status: LeadStatus): boolean {
  return status === INITIAL_LEAD_STATUS;
}

// Lead Timeline vocabulary. Keep in sync with the `lead_activities.type` check constraint in
// supabase/migrations/20261005120000_lead_notes_tasks_timeline.sql.
export const LEAD_ACTIVITY_TYPES = [
  "lead_created",
  "status_change",
  "note_added",
  "task_created",
  "task_rescheduled",
  "task_completed",
  "task_cancelled",
  "lead_assigned",
] as const;

export type LeadActivityType = (typeof LEAD_ACTIVITY_TYPES)[number];

export const TIMELINE_FILTERS = ["all", "status", "notes", "tasks"] as const;
export type TimelineFilter = (typeof TIMELINE_FILTERS)[number];

/** The activity types each timeline tab shows. "all" is every type. */
export const TIMELINE_FILTER_TYPES: Record<Exclude<TimelineFilter, "all">, readonly LeadActivityType[]> = {
  status: ["lead_created", "status_change", "lead_assigned"],
  notes: ["note_added"],
  tasks: ["task_created", "task_rescheduled", "task_completed", "task_cancelled"],
};

// Where a lead came from. Keep in sync with the `lead_data.lead_source` check constraint in
// supabase/migrations/20261117120000_portal_leads_99acres.sql. custom_webhook = sent by the company's own tools to its
// webhook URL (shown as "Webhook"); 99acres = pushed by the 99acres portal (src/lib/portal-leads/portals.ts).
// magicbricks = pushed by MagicBricks (src/lib/magicbricks/magicbricks.ts; supabase/migrations/20261118170000_magicbricks_leads.sql).
// housing = pushed by Housing.com (src/lib/housing/housing.ts; supabase/migrations/20261120120000_housing_leads.sql).
// sulekha = pushed by Sulekha (src/lib/sulekha/sulekha.ts; supabase/migrations/20261124120000_sulekha_leads.sql).
// nobroker = pushed by NoBroker (src/lib/nobroker/nobroker.ts; supabase/migrations/20261126120000_nobroker_leads.sql).
// olx_home = pushed by OLX Home (src/lib/olx-home/olx-home.ts; supabase/migrations/20261127120000_olx_home_leads.sql).
// roofandfloor = pushed by RoofandFloor to our own spec (src/lib/roofandfloor/roofandfloor.ts; supabase/migrations/20261130120000_roofandfloor_leads.sql).
export const LEAD_SOURCES = ["facebook", "telecaller", "google_ads", "custom_webhook", "99acres", "magicbricks", "housing", "sulekha", "nobroker", "olx_home", "roofandfloor"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];
export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = { facebook: "Facebook", telecaller: "Telecaller", google_ads: "Google Ads", custom_webhook: "Webhook", "99acres": "99acres", magicbricks: "MagicBricks", housing: "Housing.com", sulekha: "Sulekha", nobroker: "NoBroker", olx_home: "OLX Home", roofandfloor: "RoofandFloor" };

/** Sources whose leads have no Facebook Page or ad, so the Page / Ad filters are greyed out and cleared on them. */
export const SOURCES_WITHOUT_PAGE_AD: readonly LeadSource[] = ["google_ads", "custom_webhook", "99acres", "magicbricks", "housing", "sulekha", "nobroker", "olx_home", "roofandfloor"];

// Where a call-in lead can say it came from: every lead platform except Telecaller (how it entered, not where the
// person came from), in LEAD_SOURCES order. Taken from LEAD_SOURCES, so a new platform joins the "+" form here by
// itself. The database decides which of them the company has connected right now (call_in_platform_connected) and
// must list a new platform too: call-in-platforms.test.ts fails until call_in_platforms(), call_in_platform_connected()
// and lead_data_came_from_check name it (supabase/migrations/20261201120000_call_in_came_from_all_platforms.sql).
export type CallInPlatform = Exclude<LeadSource, "telecaller">;
export const CALL_IN_PLATFORMS = LEAD_SOURCES.filter((source): source is CallInPlatform => source !== "telecaller") as readonly CallInPlatform[] as readonly [CallInPlatform, ...CallInPlatform[]];
/** What a call-in lead is credited to on the platforms that have named ads: a Facebook ad, a Google Ads campaign. The
 * other platforms have none, so the "+" form shows only their name. */
export const CALL_IN_REF_LABELS: Partial<Record<CallInPlatform, string>> = { facebook: "Ad", google_ads: "Campaign" };

// Call-in lead form limits; the create_telecaller_lead RPC enforces the same.
export const CALL_IN_TEXT_MAX_LENGTH = 200;
export const CALL_IN_PHONE_MAX_LENGTH = 30;
export const CALL_IN_PHONE_MIN_DIGITS = 10;

// The Leads page "Assignee" filter: one of these two shortcuts, or a member's user id.
export const ASSIGNEE_FILTER_SHORTCUTS = ["me", "unassigned"] as const;

// The Leads page / dashboard "Campaign" filter: a Google Ads campaign id (Google's int64, kept as digits) or
// "unattributed". Digits only, because the id is placed inside a PostgREST or() filter.
export const GOOGLE_CAMPAIGN_ID_PATTERN = /^\d{1,30}$/;

export const NOTE_MAX_LENGTH = 2000;
export const TASK_TITLE_MAX_LENGTH = 200;
export const TASK_DESCRIPTION_MAX_LENGTH = 2000;

/** Ready-made task titles for the Add Task form. The chosen text is saved as the plain title, so nothing server-side depends on this list. */
export const TASK_TITLE_PRESETS = [
  "Call Back",
  "Send WhatsApp",
  "Follow Up",
  "Send Brochure",
  "Send Price List",
  "Site Visit",
] as const;

/** Select value for "Other (type your own)". Not a title, so it can never collide with a preset or be saved by accident. */
export const TASK_TITLE_OTHER = "__other__";

// Task repeat rules. Keep in sync with the `lead_tasks.repeat_rule` check constraint in
// supabase/migrations/20261007120000_lead_task_due_time_repeat.sql.
export const TASK_REPEAT_RULES = ["none", "daily", "weekly", "monthly", "yearly"] as const;
export type TaskRepeatRule = (typeof TASK_REPEAT_RULES)[number];

/** The "Select Repeat this Task" options, in the order and wording the form shows. */
export const TASK_REPEAT_OPTIONS: ReadonlyArray<{ value: TaskRepeatRule; label: string }> = [
  { value: "daily", label: "Everyday" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
  { value: "none", label: "Don't Repeat" },
];

export const DUE_DATE_PRESETS = ["today", "tomorrow", "3_days", "1_week", "1_month", "custom"] as const;
export type DueDatePreset = (typeof DUE_DATE_PRESETS)[number];

/** The "Due Date" options, in the order and wording the form shows. */
export const DUE_DATE_PRESET_OPTIONS: ReadonlyArray<{ value: DueDatePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "tomorrow", label: "Tomorrow" },
  { value: "3_days", label: "3 Days From Now" },
  { value: "1_week", label: "1 Week From Now" },
  { value: "1_month", label: "1 Month From Now" },
  { value: "custom", label: "Custom" },
];
