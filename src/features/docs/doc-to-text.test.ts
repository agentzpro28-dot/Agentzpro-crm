import { afterEach, expect, it } from "vitest";
import { COPY_TEXT_ATTRIBUTE, docToText } from "./doc-to-text";

const SOURCE = "https://crm.agentzpro.com/docs/integrations/example";

function article(html: string): HTMLElement {
  const element = document.createElement("article");
  element.innerHTML = html;
  document.body.appendChild(element);
  return element;
}

afterEach(() => {
  document.body.innerHTML = "";
});

it("copies a whole doc as Markdown: title, Source line, intro, steps, field list, table, sample JSON and warning", () => {
  const doc = article(`
    <span class="badge">Integrations</span>
    <h1>Example Portal</h1>
    <p class="intro">
      Leads arrive through a <strong>secret</strong> webhook URL, for example <code>/api/webhooks/x</code>.
    </p>
    <section>
      <h2>Set it up</h2>
      <ol class="stepList">
        <li class="step"><span class="stepNumber">1</span><div><h3>Generate your URL</h3><p>On the Integrations page, select Generate.</p></div></li>
        <li class="step"><span class="stepNumber">2</span><div><h3>Send it</h3><p>Give it to your account manager.</p></div></li>
      </ol>
    </section>
    <section>
      <h2>Fields</h2>
      <ul class="sourceList">
        <li><span><code>name</code> / <code>full_name</code></span><span>Lead's name.</span></li>
        <li>Method: <strong>POST</strong></li>
      </ul>
      <table>
        <thead><tr><th>Code</th><th>Meaning</th></tr></thead>
        <tbody>
          <tr><td>200</td><td>Lead saved ("accepted": 1).</td></tr>
          <tr><td>400</td><td>Not saved: a | b.</td></tr>
        </tbody>
      </table>
      <pre>{
  "name": "Ravi Kumar"
}</pre>
    </section>
    <section>
      <div class="warning"><h2>Before you regenerate</h2><ul><li>The old URL stops after <strong>7 days</strong>.</li></ul></div>
    </section>
  `);

  expect(docToText(doc, SOURCE)).toBe(
    [
      "# Example Portal",
      "",
      `Source: ${SOURCE}`,
      "",
      "Leads arrive through a **secret** webhook URL, for example `/api/webhooks/x`.",
      "",
      "## Set it up",
      "",
      "1. **Generate your URL**",
      "   On the Integrations page, select Generate.",
      "2. **Send it**",
      "   Give it to your account manager.",
      "",
      "## Fields",
      "",
      "- `name` / `full_name` — Lead's name.",
      "- Method: **POST**",
      "",
      "| Code | Meaning |",
      "| --- | --- |",
      '| 200 | Lead saved ("accepted": 1). |',
      "| 400 | Not saved: a \\| b. |",
      "",
      "```",
      "{",
      '  "name": "Ravi Kumar"',
      "}",
      "```",
      "",
      "## Before you regenerate",
      "",
      "- The old URL stops after **7 days**.",
      "",
    ].join("\n"),
  );
});

it("copies the replacement text of a marked element and leaves out an element marked empty", () => {
  const doc = article(`
    <h1>RoofandFloor</h1>
    <ul>
      <li>URL: <code ${COPY_TEXT_ATTRIBUTE}="https://&lt;your-domain&gt;/hook/&lt;YOUR_TOKEN&gt;">https://crm.example.com/hook/SECRET123</code>
        <span ${COPY_TEXT_ATTRIBUTE}="">(shown only to you)</span></li>
    </ul>
  `);

  const text = docToText(doc, SOURCE);
  expect(text).toContain("- URL: `https://<your-domain>/hook/<YOUR_TOKEN>`\n");
  expect(text).not.toContain("SECRET123");
  expect(text).not.toContain("shown only to you");
});

it("leaves out hidden parts, buttons and icons", () => {
  const doc = article(`
    <h1>Title</h1>
    <p>Visible <span aria-hidden="true">decoration</span>text.</p>
    <p hidden>Hidden paragraph.</p>
    <button type="button">Click me</button>
    <svg><text>icon</text></svg>
  `);

  expect(docToText(doc, SOURCE)).toBe(`# Title\n\nSource: ${SOURCE}\n\nVisible text.\n`);
});

it("puts the Source line first when the doc has no title", () => {
  const doc = article("<p>Only a paragraph.</p>");
  expect(docToText(doc, SOURCE)).toBe(`Source: ${SOURCE}\n\nOnly a paragraph.\n`);
});
