// Tells the server that this page was opened. See api/visit.js for what is kept.
if (self === top) navigator.sendBeacon?.('/api/visit', location.href);
