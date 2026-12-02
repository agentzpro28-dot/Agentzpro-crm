"use client";

import { Check, Copy, Eye, EyeOff, KeyRound, Loader2, RefreshCw, Unplug, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { LoadingState, Notice, StatusBadge } from "@/components/ui";
import { GoogleIcon } from "@/features/connection/brand-icons";
import { IntegrationCardTitle } from "@/features/connection/integration-card-title";
import { formatDateTime } from "@/lib/date-utils";
import {
  createGoogleAdsWebhook, disconnectGoogleAds, getGoogleAdsAccountOptions, getGoogleAdsOverview, saveGoogleAdsAccounts,
  stopGoogleAdsWebhook, type GoogleAdsAccountOption, type GoogleAdsOverview,
} from "@/services/crm-api-client";

type Busy = "webhook" | "stop" | "accounts" | "save" | "disconnect" | null;

// Shown once after Google's redirect back to /connection?google=<result>.
const CALLBACK_MESSAGES: Record<string, { tone: "success" | "danger" | "warning"; text: string }> = {
  connected: { tone: "success", text: "Google Ads is connected. Choose the accounts your lead forms run in." },
  denied: { tone: "warning", text: "Google sign-in was cancelled. Nothing was connected." },
  scope_missing: { tone: "warning", text: "Google Ads access was not ticked on the Google screen, so nothing was connected. Try again and allow Google Ads." },
  failed: { tone: "danger", text: "Google sign-in could not be completed. Try again." },
};

/**
 * Google Ads on the Connection page. The owner is asked to complete both parts, in this order:
 * 1. Google sign-in (read-only): used only to show which campaign each lead came from.
 * 2. Lead form webhook: the URL and key the owner pastes into each Google Ads lead form. This alone delivers leads,
 *    so it is never locked behind step 1 (e.g. an agency-run Google Ads account the owner cannot sign in to).
 */
export function GoogleAdsConnectionCard() {
  const [overview, setOverview] = useState<GoogleAdsOverview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState<Busy>(null);
  const [message, setMessage] = useState<{ tone: "success" | "danger" | "warning"; text: string } | null>(null);
  const [accountOptions, setAccountOptions] = useState<GoogleAdsAccountOption[] | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [stoppedNotice, setStoppedNotice] = useState(false);
  const [copied, setCopied] = useState<"url" | "key" | null>(null);
  // The URL (it carries the token) and the key are secrets: each hidden like a password until the owner chooses to
  // show it. Copy works either way.
  const [showUrl, setShowUrl] = useState(false);
  const [showKey, setShowKey] = useState(false);

  useEffect(() => {
    const result = new URLSearchParams(window.location.search).get("google");
    const callbackMessage = result ? CALLBACK_MESSAGES[result] ?? null : null;
    if (callbackMessage) window.history.replaceState(null, "", window.location.pathname);
    let active = true;
    void getGoogleAdsOverview({ campaigns: true })
      .then((data) => { if (active) { setOverview(data); setMessage(callbackMessage); } })
      .catch((error: unknown) => { if (active) setMessage({ tone: "danger", text: errorText(error, "Google Ads details could not be loaded. Try again.") }); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  async function reload(): Promise<void> {
    setOverview(await getGoogleAdsOverview({ campaigns: true }));
  }

  async function run(action: Exclude<Busy, null>, task: () => Promise<void>): Promise<void> {
    setBusy(action);
    setMessage(null);
    try {
      await task();
    } catch (error) {
      setMessage({ tone: "danger", text: errorText(error, "The request could not be completed. Try again.") });
    } finally {
      setBusy(null);
    }
  }

  async function copy(kind: "url" | "key", value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      setMessage({ tone: "warning", text: "Copy did not work in this browser. Select the text and copy it instead." });
    }
  }

  const canManage = overview?.canManage === true;
  const webhook = overview?.webhook ?? null;

  return <section className="panel integration-card integration-card--google" aria-labelledby="google-ads-title"><div className="panel__body stack">
    <div className="section-title"><IntegrationCardTitle id="google-ads-title" icon={GoogleIcon} title="Google Ads" description="Receive leads from your Google Ads lead forms." guide={{ href: "/docs/integrations/google-ads", text: "Read the setup guide before you connect Google Ads" }} />
      {overview ? <StatusBadge tone={overview.hasWebhook ? "success" : overview.webhookStopped ? "danger" : "info"}>{overview.hasWebhook ? "Receiving leads" : overview.webhookStopped ? "Disconnected" : "Not set up"}</StatusBadge> : null}
    </div>
    {message ? <Notice tone={message.tone} title={message.text} /> : null}
    {isLoading ? <LoadingState label="Loading Google Ads details" /> : null}
    {overview && !canManage ? <Notice tone="info" title="Only the company owner can set up Google Ads." /> : null}
    {overview && canManage ? <>
      {/* Only until leads arrive: the same condition that turns the badge to Receiving leads. */}
      {overview.hasWebhook ? null : <p className="field-help"><strong>Complete steps 1 and 2 to start receiving leads to your account.</strong></p>}
      <div className="google-ads-step">
        <h3><span className="google-step-number" aria-hidden="true">1</span>Campaign names</h3>
        <p className="field-help">Sign in with Google so each lead shows the campaign it came from. AgentzPro CRM only reads your campaign and ad group names; it never changes your campaigns, budgets or billing. <Link href="/privacy-policy">Privacy Policy</Link></p>
        {overview.needsReconnect ? <Notice tone="warning" title="Google stopped accepting this sign-in. Sign in with Google again so campaign names keep loading." /> : null}
        {overview.connection ? <>
          <div className="meta-list">
            <div className="meta-item"><span>Google account</span><strong>{overview.connection.email}</strong></div>
            <div className="meta-item"><span>Connected</span><strong>{formatDateTime(overview.connection.connectedAt)}</strong></div>
            <div className="meta-item"><span>Ads accounts</span><strong>{overview.linkedAccounts.length > 0 ? overview.linkedAccounts.map((account) => account.name ?? formatCustomerId(account.customerId)).join(", ") : "None chosen"}</strong></div>
          </div>
          {accountOptions ? <div className="stack">
            {accountOptions.length === 0 ? <p className="field-help">This Google account has no Google Ads accounts it can open.</p> : <div className="google-account-list">{accountOptions.map((account) => <label className="google-account-list__item" key={account.customerId}>
              <input type="checkbox" checked={selected.includes(account.customerId)} onChange={() => setSelected((current) => current.includes(account.customerId) ? current.filter((id) => id !== account.customerId) : [...current, account.customerId])} />
              <span><strong>{account.name ?? "Unnamed account"}</strong><small>{formatCustomerId(account.customerId)}{account.loginCustomerId ? ` · via manager ${formatCustomerId(account.loginCustomerId)}` : ""}</small></span>
            </label>)}</div>}
            <div className="button-group">
              <button className="button google-button-blue" type="button" disabled={busy === "save"} onClick={() => void run("save", async () => { await saveGoogleAdsAccounts(selected); setAccountOptions(null); await reload(); setMessage({ tone: "success", text: "Google Ads accounts saved." }); })}>{busy === "save" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <Check aria-hidden="true" size={18} />}Save accounts</button>
              <button className="button button--secondary" type="button" onClick={() => setAccountOptions(null)}><X aria-hidden="true" size={18} />Cancel</button>
            </div>
          </div> : null}
          {confirmDisconnect ? <span className="field-help">This removes only the Google sign-in. Leads keep arriving; new leads will not get campaign names until you sign in again. To stop leads, use Stop receiving Google Ads leads in step 2.</span> : null}
          <div className="button-group">
            {!accountOptions ? <button className="button button--secondary" type="button" disabled={busy === "accounts"} onClick={() => void run("accounts", async () => { const { accounts } = await getGoogleAdsAccountOptions(); setAccountOptions(accounts); setSelected(accounts.filter((account) => account.selected).map((account) => account.customerId)); })}>{busy === "accounts" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <Check aria-hidden="true" size={18} />}Choose accounts</button> : null}
            {overview.needsReconnect ? <GoogleSignInButton /> : null}
            {confirmDisconnect ? <>
              <button className="button button--danger google-button-red" type="button" disabled={busy === "disconnect"} onClick={() => void run("disconnect", async () => { await disconnectGoogleAds(); setConfirmDisconnect(false); setAccountOptions(null); await reload(); setMessage({ tone: "success", text: "Google sign-in removed. Leads keep arriving." }); })}>{busy === "disconnect" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <Unplug aria-hidden="true" size={18} />}Disconnect Google</button>
              <button className="button button--secondary" type="button" onClick={() => setConfirmDisconnect(false)}><X aria-hidden="true" size={18} />Cancel</button>
            </> : <button className="button button--danger google-button-red" type="button" onClick={() => setConfirmDisconnect(true)}><Unplug aria-hidden="true" size={18} />Disconnect Google</button>}
          </div>
        </> : <div className="button-group"><GoogleSignInButton /></div>}
      </div>

      <div className="google-ads-step">
        <h3><span className="google-step-number" aria-hidden="true">2</span>Lead form webhook</h3>
        {overview.webhookStopped && !webhook ? null : <p className="field-help">In Google Ads, open each lead form, go to Lead delivery → Webhook integration, and paste this URL and key. Then select Send test data.</p>}
        {webhook ? <>
          <p className="field-help"><strong>Running more campaigns?</strong> Paste this same URL and key into each lead form. No new key needed.</p>
          <div className="field"><label htmlFor="google-webhook-url">Webhook URL</label>
            <div className="google-copy-row"><input id="google-webhook-url" type={showUrl ? "text" : "password"} autoComplete="off" readOnly value={webhook.url} onFocus={(event) => event.currentTarget.select()} />
              <button className="google-copy-row__action" type="button" aria-pressed={showUrl} aria-label={showUrl ? "Hide webhook URL" : "Show webhook URL"} onClick={() => setShowUrl((current) => !current)}>{showUrl ? <EyeOff aria-hidden="true" size={16} /> : <Eye aria-hidden="true" size={16} />}{showUrl ? "Hide" : "Show"}</button>
              <button className={`google-copy-row__action${copied === "url" ? " google-copy-row__action--done" : ""}`} type="button" onClick={() => void copy("url", webhook.url)}>{copied === "url" ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}{copied === "url" ? "Copied" : "Copy"}</button></div></div>
          <div className="field"><label htmlFor="google-webhook-key">Key</label>
            <div className="google-copy-row"><input id="google-webhook-key" type={showKey ? "text" : "password"} autoComplete="off" readOnly value={webhook.key} onFocus={(event) => event.currentTarget.select()} />
              <button className="google-copy-row__action" type="button" aria-pressed={showKey} onClick={() => setShowKey((current) => !current)}>{showKey ? <EyeOff aria-hidden="true" size={16} /> : <Eye aria-hidden="true" size={16} />}{showKey ? "Hide" : "Show"}</button>
              <button className={`google-copy-row__action${copied === "key" ? " google-copy-row__action--done" : ""}`} type="button" onClick={() => void copy("key", webhook.key)}>{copied === "key" ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}{copied === "key" ? "Copied" : "Copy"}</button></div></div>
          {/* A real lead with the current key replaces the test / last-lead lines: leads are arriving, and from which campaigns. */}
          {webhook.lastLeadAt ? <div className="google-arrival">
            <strong className="google-arrival__status">Leads arriving<Check aria-hidden="true" size={18} /></strong>
            {webhook.campaigns && webhook.campaigns.length > 0 ? <ul className="google-arrival__campaigns" aria-label="Campaigns sending leads">
              {webhook.campaigns.map((campaign) => <li key={campaign.id}>{campaign.name}<Check aria-hidden="true" size={16} /></li>)}
            </ul> : null}
          </div> : <div className="meta-list">
            <div className={`meta-item${webhook.lastTestAt ? " google-status--ok" : ""}`}><span>Test lead</span><strong>{webhook.lastTestAt ? `Received ✓ ${formatDateTime(webhook.lastTestAt)}` : "Not received yet"}</strong></div>
            <div className="meta-item"><span>Last lead</span><strong>None yet</strong></div>
          </div>}
          {confirmRotate ? <span className="field-help">The old key stops working at once. Any lead a form sends before you paste the new key into it is lost; Google does not resend it.</span> : null}
          <div className="button-group">
            {confirmRotate ? <>
              <button className="button button--danger google-button-red" type="button" disabled={busy === "webhook"} onClick={() => void run("webhook", async () => { await createGoogleAdsWebhook(); await reload(); setConfirmRotate(false); setMessage({ tone: "success", text: "New key created. Paste it into your Google Ads lead forms." }); })}>{busy === "webhook" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <RefreshCw aria-hidden="true" size={18} />}Replace key</button>
              <button className="button button--secondary" type="button" onClick={() => setConfirmRotate(false)}><X aria-hidden="true" size={18} />Cancel</button>
            </> : <button className="button button--secondary" type="button" onClick={() => setConfirmRotate(true)}><RefreshCw aria-hidden="true" size={18} />Replace key</button>}
          </div>
          <div className="button-group">
            <button className="button button--danger google-button-red" type="button" disabled={busy === "stop"} onClick={() => void run("stop", async () => { await stopGoogleAdsWebhook(); setConfirmRotate(false); await reload(); setStoppedNotice(true); })}>{busy === "stop" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <Unplug aria-hidden="true" size={18} />}Stop receiving Google Ads leads</button>
          </div>
        </> : overview.webhookStopped ? <>
          <p className="google-stopped">Lead arrival stopped<X aria-hidden="true" size={18} /></p>
          <p className="field-help">To reconnect, generate a new webhook URL and key and add them to your Google Ads lead forms.</p>
          <div className="button-group"><button className="button google-button-blue" type="button" disabled={busy === "webhook"} onClick={() => void run("webhook", async () => { await createGoogleAdsWebhook(); await reload(); setMessage({ tone: "success", text: "New webhook URL and key created. Add them to your Google Ads lead forms." }); })}>{busy === "webhook" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <KeyRound aria-hidden="true" size={18} />}Generate new webhook URL and key</button></div>
        </> : <div className="button-group"><button className="button google-button-blue" type="button" disabled={busy === "webhook"} onClick={() => void run("webhook", async () => { await createGoogleAdsWebhook(); await reload(); })}>{busy === "webhook" ? <Loader2 className="spin" aria-hidden="true" size={18} /> : <KeyRound aria-hidden="true" size={18} />}Create webhook URL and key</button></div>}
      </div>
      {stoppedNotice ? <LeadsStoppedPopup onOk={() => setStoppedNotice(false)} /> : null}
    </> : null}
  </div></section>;
}

/**
 * Shown once leads are already stopped on our side (same look as the app's other pop-ups, OK only). It tells the
 * owner the one step left on their side: remove the URL and key from the lead forms so Google stops sending.
 */
function LeadsStoppedPopup({ onOk }: { onOk: () => void }) {
  const titleId = useId();
  const okRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { okRef.current?.focus(); }, []);
  return <div className="mvp-invite-popup__backdrop" onKeyDown={(event) => { if (event.key === "Escape") onOk(); }}>
    <div className="mvp-invite-popup" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
      <span className="mvp-invite-popup__icon google-stop-popup__icon" aria-hidden="true"><Unplug size={28} /></span>
      <h4 id={titleId}>Google Ads leads disconnected</h4>
      <p>AgentzPro will no longer accept leads from Google Ads. To stop Google from sending them, remove the webhook URL and key from your Google Ads lead forms and save.</p>
      <button type="button" className="mvp-invite-popup__ok" ref={okRef} onClick={onOk}>OK</button>
    </div>
  </div>;
}

/** Google's branded "Sign in with Google" button (developers.google.com/identity/branding-guidelines). */
function GoogleSignInButton() {
  // A full-page navigation, not fetch: the route answers with a redirect to Google's consent screen.
  return <a className="google-signin-button" href="/api/integrations/google/connect">
    <GoogleIcon size={18} />
    <span>Sign in with Google</span>
  </a>;
}

function formatCustomerId(customerId: string): string {
  return /^\d{10}$/.test(customerId) ? `${customerId.slice(0, 3)}-${customerId.slice(3, 6)}-${customerId.slice(6)}` : customerId;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
