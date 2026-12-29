---
title: Directory
description: Who is live on the Personal Finance Protocol, and every US institution the registry knows, each labeled by whether it's on PFP, reachable through a service, or only listed.
---

# Directory

Who is on the Personal Finance Protocol, read live from the registry at `api.personalfinanceprotocol.org`. Every entry below is what the registry has checked, never a claim of ours.

- **Live on PFP:** publishers whose domain the registry verified and whose identity its operator checked: providers, data services and platforms. Each one's keys are at its own domain.
- **Reachable through a service:** an institution that isn't on PFP itself, but a service on PFP says it can deliver requests to it.
- **Listed:** an institution known only from public records that a data publisher signed, such as FDIC and NCUA call reports and the FFIEC HMDA panel. It hasn't joined.

Each label is the registry's, and the counts are never added together. The same lookups are in the API (`GET /v1/registry/lenders`, `GET /v1/registry/directory/stats`) and the MCP connector's `lookup_lender`.

Each domain live on PFP has its own page, `/directory/<domain>/`, with what the registry checked and where that provider's own pages are. A "Runs on PFP" badge on a provider's site links to it.

Is your institution listed but not on PFP? [Join as a provider](/join/) and your own signed profile takes over its listing.
