#!/usr/bin/env bash
# Downloads third-party files into research/raw/: the registry's sources, and (in "all", the default) the research
# files the plan refers to.
#   bash research/fetch.sh            everything
#   bash research/fetch.sh registry   only the registry's sources: limit tables and guidelines (what the weekly refresh job runs)
#   bash research/fetch.sh manual     receipts for the files that must be downloaded in a browser (see README.md)
# They are not committed: their licences differ and some are live bank data.
set -uo pipefail
cd "$(dirname "$0")"
mkdir -p raw
failed=0

# A receipt per download, committed under receipts/: what was downloaded, from where, when, and its sha256. A receipt
# is rewritten only when the file's content changed, so re-downloading an unchanged file leaves no diff.
receipt() {
	mkdir -p receipts
	local sha
	sha=$(sha256sum "raw/$1" | cut -d' ' -f1)
	if [ -f "receipts/$1.json" ] && grep -q "\"sha256\": \"$sha\"" "receipts/$1.json"; then return; fi
	printf '{\n  "file": "%s",\n  "url": "%s",\n  "downloadedAt": "%s",\n  "bytes": %s,\n  "sha256": "%s"\n}\n' \
		"$1" "$2" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$(wc -c <"raw/$1" | tr -d ' ')" "$sha" >"receipts/$1.json"
	echo "        $1 changed"
}

# Whether a download looks like the file it should be: an .xlsx/.zip is a zip archive; anything but .html isn't a web page.
looks_right() {
	case "$1" in
	*.xlsx | *.zip) [ "$(head -c 2 "$2")" = "PK" ] ;;
	*.html) true ;;
	*) ! head -c 512 "$2" | grep -qiE '<!doctype html|<html' ;;
	esac
}

# get <file> <url> [extra curl args...]
get() {
	local file=$1 url=$2
	shift 2
	local ua="personal-finance-protocol research/fetch.sh (+https://personalfinanceprotocol.org)"
	# Download to a temporary file, so a failed or wrong download never replaces a good copy.
	if curl -fsSL -m 120 -A "$ua" "$@" -o "raw/$file.part" "$url"; then
		# A page that redirects in HTML (meta refresh) instead of HTTP: follow it once.
		local next
		next=$(grep -oiE "http-equiv=\"refresh\"[^>]*url='?[^'\">]+" "raw/$file.part" 2>/dev/null | sed -E "s/.*url='?//I" | head -1)
		if [ -n "$next" ] && ! looks_right "$file" "raw/$file.part"; then
			case "$next" in /*) next="$(echo "$url" | grep -oE '^https?://[^/]+')$next" ;; esac
			curl -fsSL -m 120 -A "$ua" "$@" -o "raw/$file.part" "$next" || true
		fi
		if looks_right "$file" "raw/$file.part"; then
			mv "raw/$file.part" "raw/$file"
			echo "ok      $file"
			[ -z "${NO_RECEIPT:-}" ] && receipt "$file" "$url"
			return 0
		fi
		echo "WRONG   $file (not the expected kind of file; the existing copy is kept)"
	fi
	rm -f "raw/$file.part"
	echo "FAILED  $file"
	failed=$((failed + 1))
	return 1
}

# guide <name> <url>: a Selling Guide page. The receipt is of the section's own text (scripts/guide-text.ts), since the
# page's HTML changes on every download.
guide() {
	NO_RECEIPT=1 get "$1.html" "$2" || return
	if bun run ../scripts/guide-text.ts "raw/$1.html" "raw/$1.txt"; then
		receipt "$1.txt" "$2"
	else
		echo "WRONG   $1 (the page's layout changed; see scripts/guide-text.ts)"
		failed=$((failed + 1))
	fi
}

MODE=${1:-all}

# Files whose sites refuse scripts (HUD USER, FFIEC): downloaded by hand into raw/, then receipted here.
if [ "$MODE" = manual ]; then
	manual() {
		if [ -f "raw/$1" ]; then echo "ok      $1 (downloaded by hand)"; receipt "$1" "$2"
		else echo "missing $1: download it in a browser (research/README.md)"; failed=$((failed + 1)); fi
	}
	manual hud-il-fy26.xlsx https://www.huduser.gov/portal/datasets/il.html
	manual ffiec-census-2026.zip https://www.ffiec.gov/data/census/flat-files
	manual ffiec-census-definitions-2026.xlsx https://www.ffiec.gov/data/census/flat-files
	manual ffiec-census-2026.pdf https://www.ffiec.gov/data/census/flat-files
	manual va-26-7-ch03.html https://www.knowva.ebenefits.va.gov/system/templates/selfservice/va_ssnew/help/customer/locale/en-US/portal/554400000001018/content/554400000314630/VA-Pamphlet-VAP26-7-Chapter-03-The-VA-Loan-and-Guaranty
	manual va-26-7-ch06.html https://www.knowva.ebenefits.va.gov/system/templates/selfservice/va_ssnew/help/customer/locale/en-US/portal/554400000001018/content/554400000314671/VA-Pamphlet-VAP26-7-Chapter-06-Refinancing-Loans
	manual usda-3555-consolidated.pdf https://www.usda.gov/sites/default/files/guidance-documents/RHS%20Consolidated%20HB-1-3555.pdf
	manual usda-3555-ch08-draft.pdf https://www.rd.usda.gov/media/file/download/usda-rd-chapter8-applicant-characteristics-draft-10012024.pdf
	manual usda-3555-ch10.pdf https://www.rd.usda.gov/files/3555-1chapter10.pdf
	manual usda-3555-ch11.pdf https://www.rd.usda.gov/files/3555-1chapter11.pdf
	manual usda-3555-ch12-draft.pdf https://www.rd.usda.gov/media/file/download/usda-rd-chapter-12-draft-11072024.pdf
	# SBA's document files refuse scripts (a 404 to curl). Neither was read for registry/guidelines/sba-*.json: see their notes.
	manual sba-sop-50-10-8.1.docx https://www.sba.gov/document/sop-50-10-lender-development-company-loan-programs
	manual sba-7a-fees-fy2027.pdf https://www.sba.gov/document/information-notice-5000-881797-fy-2027-7a-program-fees
	manual va-26-7-ch04.html https://www.knowva.ebenefits.va.gov/system/templates/selfservice/va_ssnew/help/customer/locale/en-US/portal/554400000001018/content/554400000331115/VA-Pamphlet-VAP26-7-Chapter-04-Credit-Underwriting-20260825
	# USDA Rural Development refuses scripts (403): the guaranteed loan income limits, HB-1-3555 Appendix 5
	manual usda-grh-income-limits.pdf https://www.rd.usda.gov/sites/default/files/rd-grhlimitmap.pdf
	# FEMA's site refuses scripted downloads; the D_Zone table (flood_zone's values) is on page 68
	manual fema-domain-tables-nov-2024.pdf https://www.fema.gov/sites/default/files/documents/fema_rm-domain-tables-technical-reference-nov-2024.pdf
	[ "$failed" -gt 0 ] && exit 1
	exit 0
fi
if [ "$MODE" = all ]; then

# Australia: Consumer Data Standards banking API (OpenAPI).
get cds_banking.json \
	https://raw.githubusercontent.com/ConsumerDataStandardsAustralia/standards/master/swagger-gen/api/cds_banking.json

# Australia: live product data. Point-in-time samples; a product id can be retired.
# bank <name> <base url> <product id> <label>
bank() {
	get "$1-list.json" "$2/banking/products?product-category=RESIDENTIAL_MORTGAGES&page-size=100" \
		-H "x-v: 5" -H "Accept: application/json"
	get "$1-$4.json" "$2/banking/products/$3" -H "x-v: 7" -H "Accept: application/json"
}
bank anz https://api.anz/cds-au/v1 3a86f9e4-1b41-4222-9091-5934d1fc9178 fixed
bank cba https://api.commbank.com.au/public/cds-au/v1 d044f57330eb4b9abafdde0129a5ac8b fixed5
bank westpac https://digital-api.westpac.com.au/cds-au/v1 HLVariableOffsetOwnerOccupied variable

# Brazil: Open Finance open-data loans API.
get br_loans.yml \
	https://api.github.com/repos/OpenBanking-Brasil/openapi/contents/swagger-apis/opendata-loans/1.0.1.yml \
	-H "Accept: application/vnd.github.raw"

# FIRE loan schema (Apache-2.0).
get fire_loan.json https://raw.githubusercontent.com/SuadeLabs/fire/master/schemas/loan.json

fi

# US loan limits, converted into registry/limits/ by scripts/build-limit-tables.ts.
# FHFA conforming loan limits by county, by year (the HERA-based full county list).
for y in 2026 2027; do
	get "fhfa-cll-$y.xlsx" "https://www.fhfa.gov/document/d/cll/fullcountyloanlimitlist${y}_hera-based_final_flat.xlsx"
done
# HUD FHA forward mortgage limits by county, and the file layout (CHUMS data files).
get hud-fha-forward-2026.txt https://apps.hud.gov/pub/chums/cy2026-forward-limits.txt
get hud-chums-index.html https://apps.hud.gov/pub/chums/
get hud-ml-2025-23.pdf https://www.hud.gov/sites/dfiles/hudclips/documents/2025-23hsgml.pdf
get hud-hecm-2026.txt https://apps.hud.gov/pub/chums/cy2026-hecm-limits.txt
get hud-ml-2025-22.pdf https://www.hud.gov/sites/dfiles/hudclips/documents/2025-22hsgml.pdf
# CY2027 forward and HECM limits, announced in FHA INFO 2026-29 (December 2, 2026), not a Mortgagee Letter:
# https://www.hud.gov/hud-partners/single-family-fha-info
get hud-fha-forward-2027.txt https://apps.hud.gov/pub/chums/cy2027-forward-limits.txt
get hud-hecm-2027.txt https://apps.hud.gov/pub/chums/cy2027-hecm-limits.txt
# Area median income by census tract: Fannie Mae (HomeReady), Freddie Mac (Home Possible), FHFA's housing-goals file.
get fannie-ami-tract.xlsx https://singlefamily.fanniemae.com/media/document/xlsx/income-eligibility-census-tract-lookup-spreadsheet
get freddie-home-possible-eligible-2026-ami-with-tracts.xlsx https://sf.freddiemac.com/docs/xlsx/home-possible-eligible-2026-ami-with-tracts.xlsx
get freddie-2026-mfi-raw-file.csv https://sf.freddiemac.com/docs/csv/2026-mfi-raw-file.csv
get freddie-medinc-readme-2025.pdf https://sf.freddiemac.com/docs/pdf/medinc_readme_2025.pdf
# The sources of registry/guidelines/fannie-mae-du.json. A changed receipt means a cited section or the Eligibility
# Matrix changed: recheck the guideline's terms and rules against it and update their checkedAt.
get fannie-eligibility-matrix.pdf https://singlefamily.fanniemae.com/media/20786/display
get fannie-ll-2026-06.pdf https://singlefamily.fanniemae.com/media/document/pdf/lender-letter-ll-2026-06-vantagescore-40-broad-lender-availability
guide fannie-sel-b2-1.5-01 https://selling-guide.fanniemae.com/sel/b2-1.5-01/loan-limits
guide fannie-sel-b3-5.1-01 https://selling-guide.fanniemae.com/sel/b3-5.1-01/general-requirements-credit-scores
guide fannie-sel-b3-5.1-02 https://selling-guide.fanniemae.com/sel/b3-5.1-02/determining-credit-score-mortgage-loan
guide fannie-sel-b3-6-02 https://selling-guide.fanniemae.com/sel/b3-6-02/debt-income-ratios
guide fannie-sel-b3-4.1-02 https://selling-guide.fanniemae.com/sel/b3-4.1-02/interested-party-contributions-ipcs

# The source of registry/guidelines/fha-203b.json: HUD Handbook 4000.1. Its file name carries the update number, so a
# new update shows here as a failed download: find the new file on hud.gov, recheck the guideline, and update this line.
get hud-4000-1.pdf https://www.hud.gov/sites/default/files/Housing/documents/40001-hsgh-Update-18.pdf

# The sources of registry/guidelines/sba-7a.json and sba-504.json: the cited sections of 13 CFR parts 120 and 121 as
# eCFR had them on the date checked, and SBA's 504 job creation notice. To recheck, set ECFR_DATE to eCFR's latest date
# for title 13 (https://www.ecfr.gov/api/versioner/v1/titles.json): a changed receipt is a section to reread.
ECFR_DATE=2026-11-30
for s in 120.131 120.151 120.160 120.210 120.220 120.801 120.861 120.862 120.870 120.910 120.931; do
	get "ecfr-13-$s.xml" "https://www.ecfr.gov/api/versioner/v1/full/$ECFR_DATE/title-13.xml?part=120&section=$s" --compressed
done
for s in 121.104 121.106 121.201 121.301; do
	get "ecfr-13-$s.xml" "https://www.ecfr.gov/api/versioner/v1/full/$ECFR_DATE/title-13.xml?part=121&section=$s" --compressed
done
get fr-2025-19072.html https://www.federalregister.gov/documents/full_text/html/2025/09/30/2025-19072.html

# FFIEC's census flat file and HUD USER's income limits refuse scripted downloads (a CAPTCHA, an empty response).
# Download them in a browser into research/raw/: see research/README.md.

if [ "$failed" -gt 0 ]; then
	echo "$failed file(s) failed"
	exit 1
fi
