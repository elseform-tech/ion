import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";

const { JSDOM } = createRequire(new URL("../apps/desktop/package.json", import.meta.url))("jsdom");

// December 16 UI review: Installed called a helper outside its loop scope.
test("Design Lab keeps the sample skill accessible when filtering installed apps", () => {
  const html = readFileSync(new URL("../docs/design/ion-design-lab.html", import.meta.url), "utf8");
  const { window } = new JSDOM('<div id="sTools"></div>', { runScripts: "outside-only" });
  try {
    const source = html.slice(
      html.indexOf("function renderTools(){"),
      html.indexOf("document.addEventListener", html.indexOf("function renderTools(){")),
    );
    window.eval("const hydrate=()=>{},icons=()=>{},ionTools=true;" + source + ";renderTools()");
    const root = window.document.querySelector("#sTools");
    root.querySelectorAll(".app-tabs button")[1].onclick();
    const input = root.querySelector("input");
    input.value = "field";
    input.oninput();
    root.querySelector(".app-open").onclick();
    assert.equal(root.querySelector(".app-read").textContent, "fieldnotes");
  } finally {
    window.close();
  }
});

// Phase 2, Dec 17. An undefined project label helper stopped the lab before the Ions tour.
test("Design Lab populates the sidebar with the project behind each question", () => {
  const html = readFileSync(new URL("../docs/design/ion-design-lab.html", import.meta.url), "utf8");
  const { window } = new JSDOM('<div id="needsGrp"></div>', { runScripts: "outside-only" });
  try {
    const source = html.slice(html.indexOf("const needsGrp="), html.indexOf("function refreshAttention("));
    window.eval(
      'const hydrate=()=>{},icons=()=>{},esc=String,NEEDS=[{id:"cart",p:"storefront",t:"Approve?"}];' +
        source +
        ";renderSidebarNeeds()",
    );
    assert.equal(window.document.querySelector("#needsGrp .sub").textContent, "storefront");
  } finally {
    window.close();
  }
});
