// Pages under /_snapshots/ are kept byte for byte as crawled, so their styles only load on a mirror host. They all ask for this address,
// which on 0d4y.dev sends the visitor to the copy that opens here. On a mirror host the badge script has the same address.
if (location.pathname.startsWith("/_snapshots/")) location.replace(location.href.replace("/_snapshots/", "/copies/"));
