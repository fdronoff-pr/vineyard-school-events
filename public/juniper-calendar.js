(() => {
  const calendarOrigin = "https://itemswap.co.uk";

  window.addEventListener("message", event => {
    if (event.origin !== calendarOrigin || event.data?.type !== "vineyard-calendar:event-opened") return;

    const calendar = [...document.querySelectorAll("iframe[src]")].find(frame => {
      if (frame.contentWindow !== event.source) return false;
      const url = new URL(frame.src);
      return url.origin === calendarOrigin && url.pathname === "/events/" && url.searchParams.get("embed") === "calendar";
    });
    if (!calendar) return;

    // Leave room for Juniper's fixed editor ribbon and the school's sticky header.
    const ribbon = document.getElementById("admin_ribbon");
    const ribbonBottom = Math.max(0, ribbon?.getBoundingClientRect().bottom || 0);
    const inset = Math.min(ribbonBottom + 64, window.innerHeight / 2);
    window.scrollBy({ top: calendar.getBoundingClientRect().top - inset, behavior: "instant" });
  });
})();
