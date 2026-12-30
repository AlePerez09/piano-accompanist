import { unpack } from "./report-data.js";
import { count, describe, describeBar, fillHistory } from "./review.js";

const $ = (id) => document.getElementById(id);

async function show() {
  let report;
  try {
    report = await unpack(location.hash.slice(1));
  } catch {
    $("title").textContent = "This report cannot be opened";
    $("about").textContent = "The link may have been cut short. Ask for it again, and open the whole link.";
    $("content").hidden = true;
    return;
  }
  const { name, title, made, sessions, focus, bars } = report;
  $("title").textContent = document.title = title;
  const date = new Date(made).toLocaleDateString([], { dateStyle: "long" });
  $("about").textContent = `Practice report${name ? ` for ${name}` : ""}, made on ${date}.`;
  $("advice").textContent = describe({ sessions, focus });
  $("bar-map").replaceChildren(...bars.map((bar) => {
    const item = document.createElement("li");
    const heading = document.createElement("strong");
    heading.textContent = `Bar ${bar.bar}`;
    const problem = describeBar(bar);
    item.append(heading, problem || `${count(bar.right, "note")} right`);
    if (bar.mistakes / (bar.right + bar.mistakes) >= 0.25) item.className = "many";
    else if (problem) item.className = "some";
    return item;
  }));
  fillHistory($("history").tBodies[0], sessions);
  $("content").hidden = false;
}

addEventListener("hashchange", show);
show();
