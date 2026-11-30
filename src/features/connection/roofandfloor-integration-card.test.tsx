import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { roofandfloorLeadsStillOnOldUrl, type RoofandFloorOverview } from "@/lib/roofandfloor/roofandfloor";

const KEY_VALUE = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const URL_VALUE = `https://crm.example.com/api/webhooks/roofandfloor/${KEY_VALUE}`;
const FAILED = { id: "log-1", createdAt: "2026-11-24T10:00:00Z", reason: "Mobile number or email not found" as const };
const WAITING: RoofandFloorOverview = { canManage: true, hasIntegration: true, disconnected: false, integration: { url: URL_VALUE, apiKey: KEY_VALUE, lastLeadAt: null, previousUrl: null, paused: false, failedRequests: [] } };
const withPrevious = (lastLeadAt: string | null, previousLastLeadAt: string | null): RoofandFloorOverview => ({
  ...WAITING, integration: { ...WAITING.integration!, lastLeadAt, previousUrl: { validUntil: "2026-12-01T12:00:00Z", lastLeadAt: previousLastLeadAt } },
});

vi.mock("@/services/crm-api-client", () => ({
  getRoofandFloorOverview: vi.fn(),
  createRoofandFloorIntegration: vi.fn(),
  setRoofandFloorPaused: vi.fn(),
  disconnectRoofandFloor: vi.fn(),
}));

const { RoofandFloorIntegrationCard, roofandfloorRelativeTime } = await import("@/features/connection/roofandfloor-integration-card");
const api = await import("@/services/crm-api-client");

let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.mocked(api.getRoofandFloorOverview).mockReset().mockResolvedValue(WAITING);
  vi.mocked(api.createRoofandFloorIntegration).mockReset().mockResolvedValue({ url: URL_VALUE });
  vi.mocked(api.setRoofandFloorPaused).mockReset().mockImplementation(async (paused) => ({ paused }));
  vi.mocked(api.disconnectRoofandFloor).mockReset().mockResolvedValue({ disconnected: true });
  writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("RoofandFloorIntegrationCard", () => {
  it("offers Generate when the company has no URL yet, then shows it", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce({ canManage: true, hasIntegration: false, disconnected: false, integration: null });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Not set up")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "RoofandFloor" })).toBeInTheDocument();
    expect(screen.getByText("Receive property enquiries from your RoofandFloor account automatically.")).toBeInTheDocument();
    expect(screen.getByText("Requires an active RoofandFloor package.")).toBeInTheDocument();
    expect(screen.getByText("Generate the webhook URL first.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Generate webhook URL" }));
    await waitFor(() => expect(api.createRoofandFloorIntegration).toHaveBeenCalledTimes(1));
    expect(await screen.findByLabelText("Webhook URL")).toHaveValue(URL_VALUE);
    expect(screen.getByText("Waiting for first lead", { selector: ".status-badge" })).toBeInTheDocument();
  });

  it("links to the RoofandFloor setup guide, opening it in a new tab", async () => {
    render(<RoofandFloorIntegrationCard />);
    const link = await screen.findByRole("link", { name: /Read the setup guide before you generate your webhook URL/ });
    expect(link).toHaveAttribute("href", "/docs/integrations/roofandfloor");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("hides the URL like a password until Show, and Copy URL copies the real URL", async () => {
    render(<RoofandFloorIntegrationCard />);
    const input = await screen.findByLabelText("Webhook URL");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Copy URL" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(URL_VALUE));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("says to send the URL and the spec page link to RoofandFloor, with no Email or WhatsApp button", async () => {
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Send this URL and the spec page link to RoofandFloor, and ask them to send a test lead.")).toBeInTheDocument();
    expect(screen.queryByText(/account manager/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Email/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /WhatsApp/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Email|WhatsApp/ })).not.toBeInTheDocument();
  });

  it("shows the optional API key hidden until Show API key, and Copy key copies the URL's own token", async () => {
    render(<RoofandFloorIntegrationCard />);
    const input = await screen.findByLabelText("API key (optional)");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveValue(KEY_VALUE);
    expect(screen.getByText("If RoofandFloor sends an API-Key header, it must be this key. It is the end of your webhook URL, not a second secret.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show API key" }));
    expect(input).toHaveAttribute("type", "text");
    expect(screen.getByLabelText("Webhook URL")).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Copy key" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(KEY_VALUE));
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy URL" })).toBeInTheDocument();
  });

  it("asks before Regenerate, says the old URL works 7 more days, and keeps the URL on Cancel", async () => {
    render(<RoofandFloorIntegrationCard />);
    await screen.findByLabelText("Webhook URL");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate URL" }));
    expect(screen.getByText(/Your old URL and API key keep working for 7 days\. Send the new URL and API key to RoofandFloor before then, or RoofandFloor will stop delivering leads\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(api.createRoofandFloorIntegration).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate URL" }));
    fireEvent.click(screen.getByRole("button", { name: "Regenerate URL" }));
    await waitFor(() => expect(api.createRoofandFloorIntegration).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("New URL and API key created. Send them to RoofandFloor.")).toBeInTheDocument();
  });

  it("warns while leads still arrive only on the old URL, with the date it stops", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue(withPrevious(null, "2026-11-24T11:00:00Z"));
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText(/Leads are still arriving on your old URL\. It stops on/)).toBeInTheDocument();
    expect(screen.getByText("Waiting for first lead", { selector: ".status-badge" })).toBeInTheDocument();
  });

  it("stops warning once the newest lead came on the new URL", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue(withPrevious("2026-11-24T12:00:00Z", "2026-11-24T11:00:00Z"));
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText(/Your old URL works until/)).toBeInTheDocument();
    expect(screen.queryByText(/Leads are still arriving on your old URL/)).not.toBeInTheDocument();
  });

  it("warns again when the old URL gets a lead after the new one did", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue(withPrevious("2026-11-24T11:00:00Z", "2026-11-24T12:00:00Z"));
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText(/Leads are still arriving on your old URL\. It stops on/)).toBeInTheDocument();
  });

  it("says until when the old URL works when nothing arrived on it", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue(withPrevious(null, null));
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText(/Your old URL works until/)).toBeInTheDocument();
  });

  it("shows Connected with the last lead time once a lead arrived on the URL", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ ...WAITING, integration: { ...WAITING.integration!, lastLeadAt: new Date().toISOString() } });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Connected", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.getByText("Last lead received just now")).toBeInTheDocument();
  });

  it("lists failed requests only when there are some: time and reason", async () => {
    render(<RoofandFloorIntegrationCard />);
    await screen.findByLabelText("Webhook URL");
    expect(screen.queryByRole("heading", { name: "Failed requests" })).not.toBeInTheDocument();
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ ...WAITING, integration: { ...WAITING.integration!, failedRequests: [FAILED] } });
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const heading = await screen.findByRole("heading", { name: "Failed requests" });
    const section = heading.closest("div")?.parentElement?.parentElement as HTMLElement;
    expect(within(section).getByText("Mobile number or email not found")).toBeInTheDocument();
  });

  it("offers Regenerate when the stored URL cannot be shown", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ ...WAITING, integration: { ...WAITING.integration!, url: null, apiKey: null } });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText(/This URL can't be shown\. Regenerate it/)).toBeInTheDocument();
    expect(screen.queryByText("Send this URL and the spec page link to RoofandFloor, and ask them to send a test lead.")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("API key (optional)")).not.toBeInTheDocument();
  });

  it("tells an employee that only the owner can set it up, with no URL", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ canManage: false, hasIntegration: true, disconnected: false, integration: null });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Only the company owner can set up RoofandFloor.")).toBeInTheDocument();
    expect(screen.getByText("Set up", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Webhook URL")).not.toBeInTheDocument();
  });

  it("shows the load error when the details cannot be loaded", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockRejectedValue(new Error("RoofandFloor details could not be loaded."));
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("RoofandFloor details could not be loaded.")).toBeInTheDocument();
  });
});

const CONNECTED_AT = "2026-11-24T09:00:00Z";
const CONNECTED: RoofandFloorOverview = { ...WAITING, integration: { ...WAITING.integration!, lastLeadAt: CONNECTED_AT } };
const PAUSED: RoofandFloorOverview = { ...WAITING, integration: { ...WAITING.integration!, lastLeadAt: CONNECTED_AT, paused: true } };

describe("RoofandFloorIntegrationCard Pause / Resume", () => {
  it("puts Regenerate URL and Pause side by side in one row", async () => {
    render(<RoofandFloorIntegrationCard />);
    const pause = await screen.findByRole("button", { name: "Pause" });
    const regenerate = screen.getByRole("button", { name: "Regenerate URL" });
    expect(pause.parentElement).toBe(regenerate.parentElement);
    // One fixed blue in light and dark mode, from this card's own CSS.
    expect(regenerate.className).toMatch(/^button \S*regenerateButton\S*$/);
  });

  it("asks first: Cancel (focused, at the top) and Esc change nothing", async () => {
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    const dialog = screen.getByRole("alertdialog", { name: "Pause RoofandFloor leads?" });
    expect(dialog).toHaveTextContent("While paused, every lead RoofandFloor sends is refused and cannot be recovered later. AgentzPro is not responsible for any leads lost during the pause. Click Resume at any time to start receiving RoofandFloor leads in your CRM again.");
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    fireEvent.click(cancel);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(api.setRoofandFloorPaused).not.toHaveBeenCalled();
  });

  it("OK pauses: the badge says Paused, the button turns to Resume and Connected is no longer shown", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce(CONNECTED).mockResolvedValue(PAUSED);
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Connected", { selector: ".status-badge" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "OK" }));
    await waitFor(() => expect(api.setRoofandFloorPaused).toHaveBeenCalledWith(true));
    expect(await screen.findByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.getByText("Paused", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(screen.queryByText(/Last lead received/)).not.toBeInTheDocument();
    expect(screen.queryByText(/The status turns Connected/)).not.toBeInTheDocument();
    expect(screen.getByText("Lead delivery paused")).toBeInTheDocument();
    expect(screen.getByText("Last lead")).toBeInTheDocument();
    expect(screen.getByText("Click Resume to start receiving RoofandFloor leads again.")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("Resume needs no pop-up and brings Pause back", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce(PAUSED).mockResolvedValue(CONNECTED);
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Resume" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(api.setRoofandFloorPaused).toHaveBeenCalledWith(false));
    expect(await screen.findByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(screen.getByText("Connected", { selector: ".status-badge" })).toBeInTheDocument();
  });

  it("stays paused after a Regenerate (Resume is still shown)", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue(PAUSED);
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate URL" }));
    const buttons = screen.getAllByRole("button", { name: "Regenerate URL" });
    fireEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(api.createRoofandFloorIntegration).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("New URL and API key created. Send them to RoofandFloor.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(api.setRoofandFloorPaused).not.toHaveBeenCalled();
  });

  it("while paused, never says leads still arrive on the old URL", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ ...PAUSED, integration: { ...PAUSED.integration!, lastLeadAt: null, previousUrl: { validUntil: "2026-12-01T12:00:00Z", lastLeadAt: "2026-11-24T11:00:00Z" } } });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText(/^Your old URL is paused too\. It stops for good on .+\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/Leads are still arriving on your old URL/)).not.toBeInTheDocument();
    expect(screen.getByText("None yet")).toBeInTheDocument();
  });

  it("shows why a pause failed and keeps Pause", async () => {
    vi.mocked(api.setRoofandFloorPaused).mockRejectedValue(new Error("RoofandFloor leads could not be paused. Try again."));
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Pause" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "OK" }));
    expect(await screen.findByText("RoofandFloor leads could not be paused. Try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
  });

  it("gives an employee no Pause, no Resume and no Paused label", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ canManage: false, hasIntegration: true, disconnected: false, integration: null });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Set up", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Resume" })).not.toBeInTheDocument();
    expect(screen.queryByText("Paused")).not.toBeInTheDocument();
  });
});

const DISCONNECTED: RoofandFloorOverview = { canManage: true, hasIntegration: true, disconnected: true, integration: null };

describe("RoofandFloorIntegrationCard Disconnect", () => {
  it("puts Disconnect in the same row as Regenerate URL and Pause, in one fixed red", async () => {
    render(<RoofandFloorIntegrationCard />);
    const disconnect = await screen.findByRole("button", { name: "Disconnect" });
    expect(disconnect.parentElement).toBe(screen.getByRole("button", { name: "Pause" }).parentElement);
    expect(disconnect.parentElement).toBe(screen.getByRole("button", { name: "Regenerate URL" }).parentElement);
    expect(disconnect.className).toMatch(/^button \S*disconnectButton\S*$/);
  });

  it("disconnects on one click with no pop-up, then shows Disconnected and Generate new webhook URL", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce(CONNECTED).mockResolvedValue(DISCONNECTED);
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() => expect(api.disconnectRoofandFloor).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Disconnected", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.getByText("Lead delivery stopped")).toBeInTheDocument();
    expect(screen.getByText("To receive RoofandFloor leads again, generate a new URL and send it to RoofandFloor.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate new webhook URL" })).toBeEnabled();
    // One fixed blue in light and dark mode, from this card's own CSS (the theme blue is too faint in dark mode).
    expect(screen.getByRole("button", { name: "Generate new webhook URL" }).className).toMatch(/^button \S*generateNewButton\S*$/);
    expect(screen.queryByLabelText("Webhook URL")).not.toBeInTheDocument();
    for (const name of ["Disconnect", "Pause", "Resume", "Regenerate URL", "Refresh"]) expect(screen.queryByRole("button", { name })).not.toBeInTheDocument();
    expect(screen.getByText("Generate the webhook URL first.")).toBeInTheDocument();
    expect(screen.queryByText("Connected")).not.toBeInTheDocument();
    expect(api.setRoofandFloorPaused).not.toHaveBeenCalled();
    expect(api.createRoofandFloorIntegration).not.toHaveBeenCalled();
  });

  it("disconnects a paused URL too", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce(PAUSED).mockResolvedValue(DISCONNECTED);
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("Disconnected", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByText("Paused")).not.toBeInTheDocument();
  });

  it("Generate new webhook URL connects again with a new URL", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce(DISCONNECTED).mockResolvedValue(WAITING);
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Generate new webhook URL" }));
    await waitFor(() => expect(api.createRoofandFloorIntegration).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("New URL and API key created. Send them to RoofandFloor.")).toBeInTheDocument();
    expect(screen.getByLabelText("Webhook URL")).toHaveValue(URL_VALUE);
    expect(screen.getByText("Waiting for first lead", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByText("Disconnected")).not.toBeInTheDocument();
  });

  it("shows why a disconnect failed and keeps the URL and Disconnect", async () => {
    vi.mocked(api.disconnectRoofandFloor).mockRejectedValue(new Error("RoofandFloor could not be disconnected. Try again."));
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(await screen.findByText("RoofandFloor could not be disconnected. Try again.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeEnabled();
    expect(screen.getByLabelText("Webhook URL")).toHaveValue(URL_VALUE);
  });

  it("tells an employee RoofandFloor is disconnected, with no buttons", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ ...DISCONNECTED, canManage: false });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Disconnected", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.getByText("Only the company owner can set up RoofandFloor.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate new webhook URL" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
  });

  it("gives an employee no Disconnect while RoofandFloor is set up", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue({ canManage: false, hasIntegration: true, disconnected: false, integration: null });
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Set up", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Disconnect" })).not.toBeInTheDocument();
  });
});

describe("roofandfloorLeadsStillOnOldUrl", () => {
  it("is true only while the newest lead came on the old URL", () => {
    expect(roofandfloorLeadsStillOnOldUrl(null, null)).toBe(false);
    expect(roofandfloorLeadsStillOnOldUrl("2026-11-24T10:00:00Z", null)).toBe(false);
    expect(roofandfloorLeadsStillOnOldUrl(null, "2026-11-24T10:00:00Z")).toBe(true);
    expect(roofandfloorLeadsStillOnOldUrl("2026-11-24T11:00:00Z", "2026-11-24T10:00:00Z")).toBe(false);
    expect(roofandfloorLeadsStillOnOldUrl("2026-11-24T10:00:00Z", "2026-11-24T11:00:00Z")).toBe(true);
  });
});

describe("roofandfloorRelativeTime", () => {
  it("reads like a person would say it", () => {
    const now = Date.parse("2026-11-24T12:00:00Z");
    expect(roofandfloorRelativeTime("2026-11-24T11:59:50Z", now)).toBe("just now");
    expect(roofandfloorRelativeTime("2026-11-24T11:55:00Z", now)).toBe("5 minutes ago");
    expect(roofandfloorRelativeTime("2026-11-21T12:00:00Z", now)).toBe("3 days ago");
  });
});

describe("RoofandFloorIntegrationCard button colours and setup line", () => {
  it("gives the first-time Generate webhook URL the fixed blue, in a spaced button row", async () => {
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValueOnce({ ...DISCONNECTED, hasIntegration: false, disconnected: false });
    render(<RoofandFloorIntegrationCard />);
    const generate = await screen.findByRole("button", { name: "Generate webhook URL" });
    // The theme blue is too faint behind white text in dark mode; this card's own class keeps one fixed blue.
    expect(generate.className).toMatch(/^button \S*generateNewButton\S*$/);
    expect(generate.parentElement?.className).toMatch(/^button-group \S*actionRow\S*$/);
  });

  it("gives the red Regenerate URL confirm its own dark-mode red", async () => {
    render(<RoofandFloorIntegrationCard />);
    fireEvent.click(await screen.findByRole("button", { name: "Regenerate URL" }));
    const confirm = screen.getAllByRole("button", { name: "Regenerate URL" }).find((button) => button.className.includes("button--danger"));
    expect(confirm?.className).toMatch(/^button button--danger \S*regenerateConfirmButton\S*$/);
    expect(confirm?.parentElement).toBe(screen.getByRole("button", { name: "Cancel" }).parentElement);
  });

  it("shows 'The status turns Connected' only until the card is Connected", async () => {
    const { unmount } = render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Waiting for first lead", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.getByText(/The status turns Connected/)).toBeInTheDocument();
    unmount();
    vi.mocked(api.getRoofandFloorOverview).mockResolvedValue(CONNECTED);
    render(<RoofandFloorIntegrationCard />);
    expect(await screen.findByText("Connected", { selector: ".status-badge" })).toBeInTheDocument();
    expect(screen.queryByText(/The status turns Connected/)).not.toBeInTheDocument();
  });
});
