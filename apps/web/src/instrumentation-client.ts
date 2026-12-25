// Some browser extensions tag the server-rendered nodes before React starts.
// Drop only that marker at startup. Other attribute mismatches remain visible.
for (const element of document.querySelectorAll('[bis_skin_checked="1"]')) {
  element.removeAttribute("bis_skin_checked");
}
