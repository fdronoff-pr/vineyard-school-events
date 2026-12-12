(() => {
  const calendarOrigin = "https://itemswap.co.uk";

  window.addEventListener("message", event => {
    if (event.origin !== calendarOrigin || event.data?.type !== "vineyard-calendar:event-opened") return;

    const calendar = [...document.querySelectorAll("iframe[src]")].find(frame => {
      if (frame.contentWindow !== event.source) return false;
      const url = new URL(frame.src);
      return url.origin === calendarOrigin && url.pathname === "/events/" && url.searchParams.get("embed") === "calendar";
    });
    calendar?.scrollIntoView({ block: "start", behavior: "instant" });
  });
})();
