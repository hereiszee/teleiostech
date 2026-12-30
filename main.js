{
  const c = window.TELEIOS || {};
  const digits = s => s.replace(/\(0\)/g, "").replace(/\D/g, "");
  const mail = subject => c.email && "mailto:" + c.email + (subject ? "?subject=" + encodeURIComponent(subject) : "");
  const booking = c.booking && (/^https?:/.test(c.booking) ? c.booking : "https://" + c.booking);
  const links = {
    email: mail(),
    call: c.phone && "tel:" + (c.phone.trim().startsWith("+") ? "+" : "") + digits(c.phone),
    whatsapp: c.whatsapp && "https://wa.me/" + digits(c.whatsapp),
    booking,
    book: booking || c.email && mail("Book a call") + "&body=" + encodeURIComponent("Hi, I would like to book a call. The best times for me are:")
  };
  const shown = { email: c.email, call: c.phone, whatsapp: c.whatsapp, booking: booking && booking.replace(/^https?:\/\/|\/$/g, "") };

  // Call, WhatsApp and booking controls start hidden and appear once config.js has a value for them.
  for (const a of document.querySelectorAll("[data-go]")) {
    const url = links[a.dataset.go];
    if (url) { a.href = url; a.hidden = false; }
  }
  for (const el of document.querySelectorAll("[data-show]"))
    if (shown[el.dataset.show]) el.textContent = shown[el.dataset.show];
  // "Ask about a website" opens an email with the subject "Asking about a website".
  if (c.email) for (const a of document.querySelectorAll(".ask")) a.href = mail(a.textContent.replace("Ask", "Asking"));

  // Phone bar: shown once the hero buttons have scrolled away, or always on a page without them.
  const bar = document.querySelector(".bar");
  const heroRow = document.querySelector(".hero .row");
  if (bar && heroRow) new IntersectionObserver(([e]) => bar.classList.toggle("off", e.isIntersecting)).observe(heroRow);

  document.getElementById("year").textContent = new Date().getFullYear();
}
