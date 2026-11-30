import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadFacebookSdk = vi.fn();

vi.mock("@/features/connection/facebook-sdk", () => ({ loadFacebookSdk }));
vi.mock("@/services/crm-api-client", async (importOriginal) => ({
  // ApiError is a real class the component branches on with instanceof, so it must come from the
  // actual module rather than be stubbed away.
  ApiError: (await importOriginal<typeof import("@/services/crm-api-client")>()).ApiError,
  getConnectionOverview: vi.fn().mockResolvedValue({ connectionStatus: "not_connected", pages: [], canManage: true }),
  connectSelectedPages: vi.fn(),
  disconnectFacebookPage: vi.fn(),
  disconnectMetaConnection: vi.fn(),
  startMetaConnection: vi.fn(),
}));

vi.stubEnv("NEXT_PUBLIC_META_APP_ID", "app-1");
vi.stubEnv("NEXT_PUBLIC_META_LOGIN_CONFIG_ID", "config-1");
vi.stubEnv("NEXT_PUBLIC_META_GRAPH_API_VERSION", "v25.0");

const { ConnectionPageClient } = await import("@/features/connection/connection-page-client");
const { getConnectionOverview, startMetaConnection } = await import("@/services/crm-api-client");

type FacebookLoginResponse = Parameters<Parameters<NonNullable<Window["FB"]>["login"]>[0]>[0];

function connectButtons(): HTMLButtonElement[] {
  return screen.getAllByRole("button", { name: /Connect Facebook/i }) as HTMLButtonElement[];
}

describe("ConnectionPageClient Facebook SDK readiness", () => {
  beforeEach(() => {
    loadFacebookSdk.mockReset();
  });

  it("keeps Connect Facebook disabled until the SDK is initialized", async () => {
    let finishInitialization: () => void = () => {};
    loadFacebookSdk.mockReturnValue(new Promise<void>((resolve) => { finishInitialization = resolve; }));
    render(<ConnectionPageClient />);

    await waitFor(() => expect(connectButtons().length).toBeGreaterThan(0));
    expect(connectButtons().every((button) => button.disabled)).toBe(true);
    expect(loadFacebookSdk).toHaveBeenCalledWith("app-1", "v25.0");

    await act(async () => { finishInitialization(); });
    await waitFor(() => expect(connectButtons().every((button) => !button.disabled)).toBe(true));
  });

  it("links to the Facebook setup guide, opening it in a new tab", async () => {
    loadFacebookSdk.mockResolvedValue(undefined);
    render(<ConnectionPageClient />);
    const link = await screen.findByRole("link", { name: /Read the setup guide before you connect your Facebook account/ });
    expect(link).toHaveAttribute("href", "/docs/integrations/facebook");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveTextContent("(opens in a new tab)");
  });

  it("enables Connect Facebook again when the page remounts after client-side navigation", async () => {
    loadFacebookSdk.mockResolvedValue(undefined);
    const firstVisit = render(<ConnectionPageClient />);
    await waitFor(() => expect(connectButtons().every((button) => !button.disabled)).toBe(true));

    firstVisit.unmount();
    render(<ConnectionPageClient />);

    await waitFor(() => expect(connectButtons().every((button) => !button.disabled)).toBe(true));
  });

  it("shows the loading failure and keeps the button disabled when the SDK cannot load", async () => {
    loadFacebookSdk.mockRejectedValue(new Error("Facebook authorization could not be loaded."));
    render(<ConnectionPageClient />);

    expect(await screen.findByText("Facebook authorization could not be loaded.")).toBeInTheDocument();
    expect(connectButtons().every((button) => button.disabled)).toBe(true);
  });

  it.each([
    ["reauthorization_required", true],
    ["active", false],
  ] as const)("shows the reconnect prompt only when the connection status is %s", async (connectionStatus, shown) => {
    loadFacebookSdk.mockResolvedValue(undefined);
    vi.mocked(getConnectionOverview).mockResolvedValueOnce({ connectionStatus, pages: [], canManage: true });
    render(<ConnectionPageClient />);
    await screen.findByText("Connection summary");
    expect(screen.queryByText("Facebook authorization needs to be renewed.") !== null).toBe(shown);
  });

  it("keeps every connect and disconnect button disabled for an employee and says only the owner can", async () => {
    loadFacebookSdk.mockResolvedValue(undefined);
    vi.mocked(getConnectionOverview).mockResolvedValueOnce({
      connectionStatus: "reauthorization_required",
      canManage: false,
      pages: [
        { id: "page-a", connectionId: "connection-1", pageName: "Page A", category: null, pageIdLastFour: "1111", status: "active", lastConnectedAt: "2026-09-01T00:00:00.000Z" },
        { id: "page-b", connectionId: "connection-1", pageName: "Page B", category: null, pageIdLastFour: "2222", status: "reauthorization_required", lastConnectedAt: "2026-09-01T00:00:00.000Z" },
      ],
    });
    render(<ConnectionPageClient />);

    expect(await screen.findByText("Only the company owner can connect or disconnect Facebook Pages.")).toBeInTheDocument();
    await waitFor(() => expect(loadFacebookSdk).toHaveBeenCalled());
    const actions = screen.getAllByRole("button", { name: /Connect Facebook|Disconnect all|^Disconnect$|Reconnect/ }) as HTMLButtonElement[];
    expect(actions.length).toBeGreaterThanOrEqual(4);
    expect(actions.every((button) => button.disabled)).toBe(true);
    // Strong blue / red in dark mode, from this card's own classes; Reconnect stays a plain secondary button.
    expect(screen.getAllByRole("button", { name: /Connect Facebook/ }).every((button) => button.classList.contains("facebook-button-blue"))).toBe(true);
    expect(screen.getAllByRole("button", { name: /Disconnect all|^Disconnect$/ }).every((button) => button.classList.contains("facebook-button-red"))).toBe(true);
    expect(screen.getAllByRole("button", { name: "Reconnect" }).every((button) => button.className === "button button--secondary")).toBe(true);
    expect(screen.getByText(/Ask the company owner to reconnect Facebook/)).toBeInTheDocument();
  });

  describe("Facebook login response", () => {
    function stubLogin(response: FacebookLoginResponse): void {
      window.FB = { init: vi.fn(), login: vi.fn((callback: (value: FacebookLoginResponse) => void) => callback(response)) };
    }

    async function clickConnect(): Promise<void> {
      loadFacebookSdk.mockResolvedValue(undefined);
      render(<ConnectionPageClient />);
      await waitFor(() => expect(connectButtons().every((button) => !button.disabled)).toBe(true));
      await act(async () => { fireEvent.click(connectButtons()[0]); });
    }

    beforeEach(() => { vi.mocked(startMetaConnection).mockClear(); });
    afterEach(() => { delete window.FB; });

    it.each([
      [{ status: "not_authorized", authResponse: null } as const, "Facebook access was not approved. Approve the requested permissions to connect your Pages."],
      [{ status: "unknown", authResponse: null } as const, "Facebook login was cancelled. Log in to Facebook to connect your Pages."],
    ])("explains %j without contacting the server", async (response, message) => {
      stubLogin(response);
      await clickConnect();
      expect(await screen.findByText(message)).toBeInTheDocument();
      expect(startMetaConnection).not.toHaveBeenCalled();
      expect(connectButtons().every((button) => !button.disabled)).toBe(true);
    });

    it("sends the token from a connected response to the server", async () => {
      vi.mocked(startMetaConnection).mockResolvedValue({ connectionId: "connection-1", pages: [] });
      stubLogin({ status: "connected", authResponse: { accessToken: "short-lived-token", expiresIn: 3600, userID: "user-1", signedRequest: "signed" } });
      await clickConnect();
      await waitFor(() => expect(startMetaConnection).toHaveBeenCalledWith("short-lived-token"));
    });

    it("puts Grant permissions on its own line under the declined-permissions text", async () => {
      const { ApiError } = await import("@/services/crm-api-client");
      vi.mocked(startMetaConnection).mockRejectedValueOnce(new ApiError("Some Facebook permissions were declined.", "META_PERMISSION_DENIED", { missingPermissions: ["leads_retrieval"] }));
      stubLogin({ status: "connected", authResponse: { accessToken: "short-lived-token", expiresIn: 3600, userID: "user-1", signedRequest: "signed" } });
      await clickConnect();
      const grant = await screen.findByRole("button", { name: "Grant permissions" });
      expect(grant.parentElement).toHaveClass("facebook-notice-action");
      expect(screen.getByText(/Missing: leads_retrieval\./)).toBeInTheDocument();
    });

    it("lists each Page in its own box, with Connect selected Pages and Cancel in one spaced row", async () => {
      vi.mocked(startMetaConnection).mockResolvedValueOnce({ connectionId: "connection-1", pages: [
        { facebookPageId: "page-1", facebookPageName: "Testing Page", assignedTasks: ["ADVERTISE", "MANAGE"], pageIdLastFour: "7223", missingTasks: [] },
        { facebookPageId: "page-2", facebookPageName: "Second Page", assignedTasks: ["ADVERTISE"], pageIdLastFour: "4410", missingTasks: ["MANAGE"] },
      ] });
      stubLogin({ status: "connected", authResponse: { accessToken: "short-lived-token", expiresIn: 3600, userID: "user-1", signedRequest: "signed" } });
      await clickConnect();
      const first = (await screen.findByText("Testing Page")).closest("label");
      const second = screen.getByText("Second Page").closest("label");
      expect(first).toHaveClass("selection-list__item");
      expect(second).toHaveClass("selection-list__item");
      expect(first).not.toBe(second);
      expect(first?.parentElement).toHaveClass("selection-list");
      const connect = screen.getByRole("button", { name: "Connect selected Pages" });
      expect(connect.parentElement).toHaveClass("button-group");
      expect(screen.getByRole("button", { name: "Cancel" }).parentElement).toBe(connect.parentElement);
    });
  });

  it("explains the missing public Meta configuration instead of loading the SDK", async () => {
    vi.stubEnv("NEXT_PUBLIC_META_APP_ID", "");
    vi.resetModules();
    const { ConnectionPageClient: UnconfiguredConnectionPageClient } = await import("@/features/connection/connection-page-client");
    render(<UnconfiguredConnectionPageClient />);

    expect(await screen.findByText("Facebook authorization is not available. Verify the public Meta configuration.")).toBeInTheDocument();
    await waitFor(() => expect(connectButtons().length).toBeGreaterThan(0));
    expect(connectButtons().every((button) => button.disabled)).toBe(true);
    expect(loadFacebookSdk).not.toHaveBeenCalled();
    vi.stubEnv("NEXT_PUBLIC_META_APP_ID", "app-1");
  });
});
