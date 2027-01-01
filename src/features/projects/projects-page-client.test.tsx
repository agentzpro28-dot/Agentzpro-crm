import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectsPageClient } from "@/features/projects/projects-page-client";
import type { ProjectSummary, ProjectUnit } from "@/features/projects/project-options";

vi.mock("@/components/task-bell", () => ({ TaskBell: () => null }));
const mocks = vi.hoisted(() => ({ readSheet: vi.fn() }));
vi.mock("read-excel-file/browser", () => ({ readSheet: mocks.readSheet }));

const tower = (id: string | null, name: string | null, available = 1, booked = 0, sold = 0) => ({ id, name, available, booked, sold });
const project = (over: Partial<ProjectSummary> = {}): ProjectSummary => ({ id: "p1", name: "Tambaram Flats", type: "flat", location: null, reraNumber: null, isActive: true, updatedAt: "t1", towers: [tower("ta", "A", 2, 0, 1), tower("tb", "B")], lastImport: null, ...over });
const unit = (over: Partial<ProjectUnit> = {}): ProjectUnit => ({ id: "u901", projectId: "p1", towerId: "ta", floor: 9, rowLabel: null, number: "901", type: "3 BHK", sizeSqft: 1420, facing: "West", price: 7500000, status: "available", updatedAt: "u1", ...over });

let projects: ProjectSummary[];
let units: Record<string, ProjectUnit[]>;
let isOwner: boolean;
let answer: (url: string, init: RequestInit) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const refused = (code: string, message: string, status = 409) => json({ error: { code, message } }, status);
const saves: { method: string; url: string; body: unknown }[] = [];

beforeEach(() => {
  projects = [project()];
  units = { "p1?tower=ta": [unit(), unit({ id: "u902", number: "902", status: "sold" }), unit({ id: "u101", number: "101", floor: 1, sizeSqft: null, facing: null })], "p1?tower=tb": [unit({ id: "b901", towerId: "tb", type: "2 BHK" })] };
  isOwner = true; saves.length = 0; mocks.readSheet.mockReset();
  answer = () => json({});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) { saves.push({ method: init.method, url, body: init.body ? JSON.parse(String(init.body)) : undefined }); return answer(url, init); }
    if (url === "/api/projects") return json({ projects, isOwner });
    return json(units[url.replace("/api/projects/", "").replace("/units", "")] ?? []);
  }));
});
const open = async () => { render(<ProjectsPageClient />); await screen.findByRole("button", { name: "Unit 901, available" }); };
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const type = (label: string | RegExp, value: string) => fireEvent.change(within(screen.getByRole("dialog")).getByLabelText(label), { target: { value } });

describe("Projects page", () => {
  it("shows the building, the counts and the first available unit", async () => {
    await open();
    expect(screen.getByText("3 homes left in 1 project.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Unit 901" })).toBeVisible();
    expect(screen.getByText("₹75 L")).toBeVisible();
    expect(screen.getByText("₹5,282")).toBeVisible();
    expect(screen.getAllByRole("group", { name: /^Floor/ }).map((line) => line.getAttribute("aria-label"))).toEqual(["Floor 9", "Floor 1"]);
    press("Unit 101, available");
    expect(screen.getAllByText("Not added")).toHaveLength(3);
    press("Tower B");
    expect(await screen.findByText("2 BHK, floor 9")).toBeVisible();
  });

  it("shows an employee everything, without any way to change it", async () => {
    isOwner = false;
    await open();
    expect(within(screen.getByRole("complementary", { name: "Unit details" })).getByText("Available")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^(edit|add|import|booked|sold)/i })).toBeNull();
  });

  it("saves a status once, keeps the unit on screen, and undoes it", async () => {
    await open();
    answer = (_url, init) => { const { status } = JSON.parse(String(init.body)); units["p1?tower=ta"][0] = unit({ status, updatedAt: "u2" }); return json(units["p1?tower=ta"][0]); };
    const panel = screen.getByRole("group", { name: "Unit status" });
    fireEvent.click(within(panel).getByRole("button", { name: "Booked" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Sold" }));
    expect(await screen.findByText("Unit 901: booked.")).toBeVisible();
    await screen.findByRole("button", { name: "Unit 901, booked" });
    expect(screen.getByRole("heading", { name: "Unit 901" })).toBeVisible();
    expect(saves).toEqual([{ method: "PATCH", url: "/api/units/u901", body: { action: "status", seen: "available", status: "booked" } }]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Undo" })).toBeEnabled());
    press("Undo");
    await screen.findByRole("button", { name: "Unit 901, available" });
    expect(saves[1].body).toEqual({ action: "status", seen: "booked", status: "available" });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("shows the new state when someone else was faster", async () => {
    await open();
    answer = () => { units["p1?tower=ta"][0] = unit({ status: "sold" }); return refused("PROJECT_CHANGED", "This was just changed by someone else."); };
    press("Booked");
    expect(await screen.findByText("Unit 901: This was just changed by someone else.")).toBeVisible();
    expect(await screen.findByRole("button", { name: "Unit 901, sold" })).toBeVisible();
  });

  it("adds a unit, after checking what was typed", async () => {
    await open();
    press("Add unit");
    press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the floor as a number");
    type(/^Floor/, "10"); type(/^Unit number/, "1001"); type(/^Type/, "3bhk"); type(/^Price/, "0.5");
    press("Add");
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the price in lakhs");
    type(/^Price/, "77.5");
    answer = () => json(unit({ id: "new", number: "1001", floor: 10 }), 201);
    press("Add");
    expect(await screen.findByText("Unit 1001: added.")).toBeVisible();
    expect(saves).toEqual([{ method: "POST", url: "/api/projects/p1/units", body: { towerId: "ta", floor: 10, rowLabel: null, number: "1001", type: "3 BHK", sizeSqft: null, facing: null, price: 7750000 } }]);
  });

  it("keeps the window for a used number, and closes it when its values are old", async () => {
    await open();
    press("Edit unit");
    answer = () => refused("UNIT_NUMBER_USED", "This unit number is already used here.");
    press("Save");
    expect(await within(screen.getByRole("dialog")).findByText("This unit number is already used here.")).toBeVisible();
    answer = () => refused("PROJECT_CHANGED", "This was just changed by someone else.");
    press("Save");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByText("This was just changed by someone else.")).toBeVisible();
  });

  it("asks before it deletes a unit, and offers it only for an available one", async () => {
    await open();
    press("Edit unit"); press("Delete unit");
    expect(saves).toEqual([]);
    press("Yes, delete");
    expect(await screen.findByText("Unit 901: deleted.")).toBeVisible();
    expect(saves[0]).toMatchObject({ method: "DELETE", url: "/api/units/u901" });
    press("Unit 902, sold"); press("Edit unit");
    expect(screen.queryByRole("button", { name: "Delete unit" })).toBeNull();
  });

  it("guides the owner to the first project", async () => {
    projects = [];
    render(<ProjectsPageClient />);
    fireEvent.click(await screen.findByRole("button", { name: "Add project" }));
    type(/^Project name/, "Mudichur Plots");
    fireEvent.click(screen.getByLabelText("Plots"));
    expect(screen.queryByRole("group", { name: "Towers" })).toBeNull();
    answer = () => { projects = [project({ id: "p2", name: "Mudichur Plots", type: "plot", towers: [] })]; return json({ id: "p2" }, 201); };
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Add project" }));
    expect(await screen.findByText("No units here yet. Add one, or import them from Excel.")).toBeVisible();
    expect(saves[0].body).toEqual({ name: "Mudichur Plots", type: "plot", location: null, reraNumber: null, towers: [] });
  });

  it("lets the owner show their only project again after it was hidden", async () => {
    projects = [project({ isActive: false })];
    await open();
    expect(screen.getByRole("heading", { name: "Tambaram Flats (hidden)" })).toBeVisible();
    press("Edit project"); press("Show project again");
    await waitFor(() => expect(saves[0]?.body).toEqual({ action: "active", isActive: true }));
  });

  it("does not remove a tower that has units, and hides a project instead of deleting it", async () => {
    await open();
    press("Edit project");
    expect(screen.getByRole("button", { name: "Remove tower A" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Delete project" })).toBeNull();
    press("Add tower"); type("Tower 3 name", "b");
    press("Save");
    expect(screen.getByRole("alert")).toHaveTextContent("Two towers cannot have the same name.");
    answer = () => { projects = [project({ isActive: false }), project({ id: "p2", name: "Velachery" })]; return json({ id: "p1" }); };
    press("Hide project");
    expect(await screen.findByText("Tambaram Flats: project hidden.")).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Tambaram Flats (hidden)" })).toBeVisible();
    expect(saves[0].body).toEqual({ action: "active", isActive: false });
  });

  describe("import", () => {
    const HEAD = ["Tower", "Floor", "Unit number", "Type", "Size sq ft", "Facing", "Price in rupees", "Status"];
    const choose = async (rows: unknown[][], name = "units.xlsx") => {
      mocks.readSheet.mockResolvedValue([HEAD, ...rows]);
      await act(async () => { fireEvent.change(screen.getByLabelText("Excel file (.xlsx)"), { target: { files: [new File(["x"], name)] } }); });
    };
    it("shows errors by row and saves nothing", async () => {
      await open(); press("Import");
      await choose([["A", 9, "903", "2 BHK", 900, null, 75, null]]);
      expect(await screen.findByText(/Price is too low/)).toBeVisible();
      expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Import" })).toBeDisabled();
      await choose([], "units.xls");
      expect(await screen.findByText("Choose an Excel file that ends in .xlsx.")).toBeVisible();
      expect(saves).toEqual([]);
    });
    it("names a unit that already exists", async () => {
      await open(); press("Import");
      answer = () => json({ existing: [2], newTowers: [], added: 0 });
      await choose([["A", 9, "901", "2 BHK", 900, null, 5000000, null]]);
      expect(await screen.findByText("Unit 901 is already in this project.")).toBeVisible();
    });
    it("previews, imports with the same id, then offers Undo", async () => {
      await open(); press("Import");
      answer = (_url, init) => json({ existing: [], newTowers: ["C"], added: JSON.parse(String(init.body)).checkOnly ? 0 : 1 });
      await choose([["C", 9, "903", "2 BHK", 900, null, 5000000, "Booked"]]);
      expect(await screen.findByText("1 unit: 0 available, 1 booked, 0 sold")).toBeVisible();
      expect(screen.getByText("New towers: C")).toBeVisible();
      projects = [project({ lastImport: { id: "i1", fileName: "units.xlsx", unitCount: 1, createdAt: "x" } })];
      press("Import 1 unit");
      expect(await screen.findByText("1 unit imported.")).toBeVisible();
      const [check, save] = saves.map((item) => item.body as { importId: string; checkOnly: boolean });
      expect([check.checkOnly, save.checkOnly, check.importId === save.importId]).toEqual([true, false, true]);
      await waitFor(() => { press("Import"); expect(screen.getByRole("button", { name: "Undo import" })).toBeVisible(); });
      press("Undo import");
      answer = () => json({ removed: 1 });
      press("Yes, remove these units");
      expect(await screen.findByText("Import undone: 1 unit removed.")).toBeVisible();
      expect(saves.at(-1)).toMatchObject({ method: "DELETE", url: "/api/projects/p1/import?import=i1" });
    });
  });
});
