// Tells the server that this page was opened. See api/visit.js for what is kept.
// Party addresses (#/…) can hold a guest's key or a sign-in, so that part is left out.
if (self === top) navigator.sendBeacon?.('/api/visit', location.href.replace(/#\/.*/s, ''));
