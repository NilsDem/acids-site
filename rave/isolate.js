// Where the server doesn't send the isolation headers: install sw.js, then reload once through it.
if (window.crossOriginIsolated) {
  sessionStorage.removeItem("rave-reloaded");
} else if ("serviceWorker" in navigator && !sessionStorage.getItem("rave-reloaded")) {
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then(({ active }) => {
    const reload = () => {
      sessionStorage.setItem("rave-reloaded", "yes");
      location.reload();
    };
    if (active.state === "activated") reload();
    else active.addEventListener("statechange", () => { if (active.state === "activated") reload(); });
  }).catch(console.error);
}
