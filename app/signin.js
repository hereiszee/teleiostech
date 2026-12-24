// Logging in, and the screens for people who cannot go further yet.
import * as db from "./db.js";
import { h, put, say, busy } from "./ui.js";
import { signOut } from "./team.js";

const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
export const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1;

const logo = () => { const mark = document.querySelector("#bar .logo svg").cloneNode(true); mark.setAttribute("class", "mark"); return mark; };

export const signInScreen = page => {
  page.classList.add("narrow", "signin");
  const err = h("p", { class: "err", id: "why", role: "alert", hidden: true });
  const wrong = (text, field) => {
    err.textContent = text; err.hidden = !text;
    for (const x of page.querySelectorAll("input")) {
      const on = x === field, about = [x.dataset.hint, on && err.id].filter(Boolean).join(" ");
      on ? x.setAttribute("aria-invalid", "true") : x.removeAttribute("aria-invalid");
      about ? x.setAttribute("aria-describedby", about) : x.removeAttribute("aria-describedby");
    }
    field?.focus();
  };
  const email = h("input", { id: "email", name: "email", type: "email", inputmode: "email", autocomplete: "username", autocapitalize: "none", spellcheck: "false" });
  const password = h("input", { id: "password", name: "password", type: "password", autocomplete: "current-password" });
  const go = h("button", { class: "btn main" }, "Log in"), link = h("button", { type: "button", class: "btn" }, "Email me a link");
  const address = () => {
    const v = email.value.trim();
    if (/^[^@\s]+@[^@\s]+$/.test(v)) return v;
    wrong("Type your email address first.", email);
  };
  link.onclick = () => address() && busy(link, async () => {
    wrong("");
    try {
      await db.ask(db.auth.signInWithOtp({ email: address(), options: { shouldCreateUser: false, emailRedirectTo: new URL("./", location).href.split("#")[0] } }));
      sent(address());
    } catch (e) { wrong(e.message); }
  }, "Sending");
  const sent = to => {
    const code = h("input", { id: "code", name: "code", inputmode: "numeric", autocomplete: "one-time-code", maxlength: 10, "data-hint": "code-h", "aria-describedby": "code-h" }), check = h("button", { class: "btn main" }, "Log in with the code");
    const h1 = h("h1", { tabindex: -1 }, "Check your email");
    wrong("");
    page.replaceChildren();
    put(page, h1, h("p", {}, `We sent a link to ${to}. It works once, within an hour, and only in this browser.`),
      iphone && installed && h("p", {}, "On an iPhone the link opens in Safari, which can’t log this app in. If the email has a code, type it here. If it doesn’t, go back and use your password."),
      h("form", { novalidate: true, onsubmit: e => {
        e.preventDefault(); const token = code.value.replace(/\D/g, "");
        if (!token) return wrong("Type the numbers from the email.", code);
        busy(check, async () => { wrong(""); try { await db.ask(db.auth.verifyOtp({ email: to, token, type: "email" })); } catch (e) { wrong(e.message); } }, "Checking");
      } }, h("div", { class: "field" }, h("label", { for: "code" }, "Code from the email"), h("small", { id: "code-h" }, "Only if the email shows one."), code), err, check),
      h("button", { type: "button", class: "text", onclick: () => { page.replaceChildren(); signInScreen(page); } }, "Go back"));
    h1.focus();
  };
  page.append(logo(), h("h1", { tabindex: -1 }, "Log in to Teleios"),
    h("form", { novalidate: true, onsubmit: e => {
      e.preventDefault();
      const to = address(); if (!to) return;
      if (!password.value) return wrong("Type your password, or ask for a link.", password);
      busy(go, async () => { wrong(""); try { await db.ask(db.auth.signInWithPassword({ email: to, password: password.value })); } catch (e) { wrong(e.message); } }, "Logging in");
    } }, h("div", { class: "field" }, h("label", { for: "email" }, "Email"), email), h("div", { class: "field" }, h("label", { for: "password" }, "Password"), password), err,
      h("div", { class: "row" }, go, link)),
    h("p", { class: "aside" }, "For the Teleios Tech team. Forgotten your password? Ask for a link, then set a new one under Account."));
  const { error, code } = db.arrived;
  if (error) wrong(error === "otp_expired" ? "That link has expired or was already used. Ask for a new one." : "That link didn’t work. Ask for a new one.");
  else if (code) wrong("That link only works in the browser you asked for it from. Ask for a new one here, or use your password.");
  db.arrived.error = db.arrived.code = null;
};

export const waitingScreen = (page, me, again) => {
  const check = h("button", { type: "button", class: "btn", onclick: () => busy(check, async () => { if (await again() === false) say("Nothing has changed yet."); }, "Checking") }, "Check again");
  page.append(h("div", { class: "empty" },
    h("h1", { tabindex: -1 }, me.active ? "Waiting for an owner to give you access" : "Your access is switched off"),
    h("p", {}, me.active ? `You’re logged in as ${me.email}. Let an owner know, and this page opens up once they’ve done it.` : `You’re logged in as ${me.email}. If that’s a mistake, ask an owner.`),
    h("div", { class: "row" }, check, h("button", { type: "button", class: "btn", onclick: e => signOut(e.currentTarget) }, "Log out"))));
};
