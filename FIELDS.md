# Field dictionary (v0.102)

Every field a product rule, screener, watch, or intent mandate can test. Generated from `src/core/fields.ts`.

- **cents** fields are integer cents; **pct** fields are 0–100 percentages.
- Resolution: the first path that has a value wins; otherwise the field is derived; otherwise the caller provides it in `inputs`. A field with no value makes its rule *unknown* (decision `needs_info`), never a silent pass or fail.
- Path selectors, applied left to right: `[key=a|b]` filters an array (`_` matches a missing key); `[key=$path]` matches a value elsewhere in the context; `[key~value]` matches arrays containing a value; `[latest:key]` takes the most recent; `[only]` takes the single match, or nothing when there are several.

| Field | Type | Source | Meaning |
| --- | --- | --- | --- |
| `creditScore` | integer | `scenario.creditScore.score`<br>`household.people[roles~borrower].creditScores[latest:asOf].value.score` | Credit score used for the scenario. |
| `coborrowerCreditScore` | integer | provided by caller (household) | Co-borrower's credit score. |
| `cosignerCreditScore` | integer | provided by caller (household) | Cosigner's credit score. |
| `creditPull` | enum: self_reported, soft, hard, tri_merge | `scenario.creditScore.pull` | How the score was obtained. |
| `dti` | pct | `scenario.dti` | Debt-to-income ratio. |
| `annualIncomeCents` | cents | `scenario.annualIncomeCents` | Qualifying annual income: stated in the scenario, or the borrowers' monthly income in the household × 12. |
| `incomePctOfAmiFannieMae` | pct | derived from `annualIncomeCents`, `censusTract`, `Fannie Mae` | Qualifying annual income as a percentage of Fannie Mae's area median income for the property's census tract, rounded up to three decimals, for rules such as a price adjustment waived at or below 100% of AMI. It needs Fannie Mae's AMI table in the context's limits (the registry can't republish it); a caller that computed it supplies it in inputs (from 0.100.0). |
| `incomePctOfAmiFreddieMac` | pct | derived from `annualIncomeCents`, `censusTract`, `Freddie Mac` | Qualifying annual income as a percentage of Freddie Mac's area median income for the property's census tract, rounded up to three decimals. It needs Freddie Mac's AMI table in the context's limits (the registry can't republish it); a caller that computed it supplies it in inputs (from 0.100.0). |
| `zip` | string | `scenario.geo.zip` | Five-digit ZIP code of the property or shopper, for products offered by ZIP code. |
| `censusTract` | string | `scenario.geo.tract` | Eleven-digit census tract of the property, for tract-level area median income. |
| `countySubdivision` | string | `scenario.geo.countySubdivision` | Five-digit county subdivision FIPS of the property (a town in New England), for HUD income limits there. Elsewhere HUD's areas are whole counties. |
| `vaEntitlementUsedCents` | cents | `scenario.borrower.vaEntitlementUsedCents` | VA guaranty entitlement the Veteran has in use and not restored (0 for full entitlement), e.g. on a VA loan they're keeping. |
| `vaAvailableGuarantyCents` | cents | derived from `loanAmountCents`, `vaEntitlementUsedCents`, `countyFips` | VA guaranty available on this loan, from the Veteran's entitlement in use, the loan amount, and (for partial entitlement above $144,000) the county's one-unit conforming limit. |
| `vaFirstUse` | boolean | `scenario.borrower.vaFirstUse` | Whether this loan is the Veteran's first use of the VA home loan benefit, for the funding fee (38 U.S.C. 3729): a later use pays the subsequent-use fee on a purchase with under 5% down, even when the entitlement was restored (from 0.100.0). |
| `vaFundingFeeExempt` | boolean | `scenario.borrower.vaFundingFeeExempt` | Whether the Veteran is exempt from the VA funding fee (38 U.S.C. 3729(c)), e.g. receiving compensation for a service-connected disability (from 0.100.0). |
| `vaResidualReduction` | boolean | `scenario.borrower.vaResidualReduction` | Whether VA's 5% reduction of the residual income guideline applies: an active duty or retired service member, or a borrower who will use nearby military facilities. |
| `grossResidualIncomeCents` | cents | `scenario.grossResidualIncomeCents` | Monthly gross qualifying income less total monthly debt, the residual income some lenders test (VA's residualIncomeCents is net of taxes and shelter expense). |
| `residualIncomeCents` | cents | `scenario.residualIncomeCents` | Monthly residual income: net income left after the housing payment, debts and obligations, and taxes, to cover family living expenses (VA Form 26-6393, item 43). |
| `householdSize` | integer | `scenario.householdSize` | People in the household, for income limits by household size (HUD publishes 1 to 8). |
| `residency` | enum: us_citizen, permanent_resident, non_permanent_resident, daca, itin, foreign_national | `scenario.residency`<br>`household.people[roles~borrower].residency.value` | Primary borrower's residency. |
| `incomeDocType` | string | `scenario.incomeDocType` | Income documentation type. |
| `incomeDocMonths` | integer | `scenario.incomeDocMonths` | Months of income documentation. |
| `incomeAccountType` | enum: personal, business | provided by caller (household) | Bank statement account type. |
| `dscr` | ratio | `scenario.dscr` | Debt service coverage ratio: the property's gross rent over its housing payment (PITIA, or ITIA when interest-only). |
| `rentalType` | enum: long_term_lease, unleased, short_term | `scenario.rentalType` | How an investment property's rent is used: an executed long-term lease, unleased (market rent), or short-term (vacation) rental. |
| `firstTimeInvestor` | boolean | `scenario.borrower.firstTimeInvestor` | Whether no borrower has owned an investment property in the last two years. |
| `borrowerCount` | integer | `scenario.borrowerCount` | Borrowers on the loan. |
| `selfEmployed` | boolean | `scenario.borrower.selfEmployed` | Whether a borrower is self-employed: stated in the scenario, or any borrower's self-employment income in the household (from 0.100.0). |
| `businessOwnershipPct` | pct | `scenario.borrower.businessOwnershipPct` | The self-employed borrower's ownership share of their business, percent. |
| `housingLates30In12` | integer | derived from `housing`, `30`, `12` | Late mortgage or rent payments of 30 days or more in the last 12 months (a 60-day late counts too), from the scenario's credit history. |
| `housingLates30In24` | integer | derived from `housing`, `30`, `24` | Late mortgage or rent payments of 30 days or more in the last 24 months (a 60-day late counts too), from the scenario's credit history. |
| `housingLates60In12` | integer | derived from `housing`, `60`, `12` | Late mortgage or rent payments of 60 days or more in the last 12 months (a 90-day late counts too), from the scenario's credit history. |
| `housingLates60In24` | integer | derived from `housing`, `60`, `24` | Late mortgage or rent payments of 60 days or more in the last 24 months (a 90-day late counts too), from the scenario's credit history. |
| `housingLates90In24` | integer | derived from `housing`, `90`, `24` | Late mortgage or rent payments of 90 days or more in the last 24 months (a 120-day late counts too), from the scenario's credit history. |
| `housingLates120In12` | integer | derived from `housing`, `120`, `12` | Late mortgage or rent payments of 120 days or more in the last 12 months, from the scenario's credit history. |
| `housingLates120In36` | integer | derived from `housing`, `120`, `36` | Late mortgage or rent payments of 120 days or more in the last 36 months, from the scenario's credit history. |
| `mortgageLates30In12` | integer | derived from `mortgage`, `30`, `12` | Late mortgage payments of 30 days or more in the last 12 months (a 60-day late counts too), from the scenario's credit history. |
| `mortgageLates30In24` | integer | derived from `mortgage`, `30`, `24` | Late mortgage payments of 30 days or more in the last 24 months (a 60-day late counts too), from the scenario's credit history. |
| `mortgageLates60In12` | integer | derived from `mortgage`, `60`, `12` | Late mortgage payments of 60 days or more in the last 12 months (a 90-day late counts too), from the scenario's credit history. |
| `mortgageLates60In24` | integer | derived from `mortgage`, `60`, `24` | Late mortgage payments of 60 days or more in the last 24 months (a 90-day late counts too), from the scenario's credit history. |
| `mortgageLates90In24` | integer | derived from `mortgage`, `90`, `24` | Late mortgage payments of 90 days or more in the last 24 months (a 120-day late counts too), from the scenario's credit history. |
| `mortgageLates120In12` | integer | derived from `mortgage`, `120`, `12` | Late mortgage payments of 120 days or more in the last 12 months, from the scenario's credit history. |
| `mortgageLates120In36` | integer | derived from `mortgage`, `120`, `36` | Late mortgage payments of 120 days or more in the last 36 months, from the scenario's credit history. |
| `monthsSinceCreditEvent` | integer | derived from `major` | Months since the most recent major credit event (a bankruptcy of any chapter, foreclosure, short sale, deed-in-lieu, or charged-off mortgage), from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceBankruptcy` | integer | derived from `bankruptcy` | Months since the most recent bankruptcy of any chapter (7, 11, or 13), measured from discharge or dismissal; 1200 when the credit history reports none. |
| `bankruptciesIn84` | integer | derived from `bankruptcy`, `84` | Bankruptcies (any chapter) in the last 84 months (seven years), by the months reported for each, from the scenario's credit history. |
| `creditEventCount` | integer | derived from `all`, `100000` | Credit events of every type the scenario's credit history reports, including loan modifications, forbearances, and notices of default. |
| `monthsSinceBankruptcyCh7` | integer | derived from `bankruptcy_ch7` | Months since the most recent Chapter 7 bankruptcy's discharge or dismissal, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceBankruptcyCh11` | integer | derived from `bankruptcy_ch11` | Months since the most recent Chapter 11 bankruptcy's discharge or dismissal, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceBankruptcyCh13` | integer | derived from `bankruptcy_ch13` | Months since the most recent Chapter 13 bankruptcy's discharge or dismissal, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceForeclosure` | integer | derived from `foreclosure` | Months since the most recent completed foreclosure, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceShortSale` | integer | derived from `short_sale` | Months since the most recent short sale (preforeclosure sale), from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceDeedInLieu` | integer | derived from `deed_in_lieu` | Months since the most recent deed-in-lieu of foreclosure, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceNoticeOfDefault` | integer | derived from `notice_of_default` | Months since the most recent notice of default, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceForbearance` | integer | derived from `forbearance` | Months since the most recent mortgage forbearance's end, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceLoanModification` | integer | derived from `loan_modification` | Months since the most recent loan modification, from the scenario's credit history; 1200 when it reports none. |
| `monthsSinceMortgageChargeOff` | integer | derived from `mortgage_charge_off` | Months since the most recent charged-off mortgage, from the scenario's credit history; 1200 when it reports none. |
| `reservesMonths` | number | provided by caller (household) | Months of payment reserves. |
| `financedProperties` | integer | `scenario.borrower.financedProperties` | Financed properties owned. |
| `youngestBorrowerAge` | integer | `scenario.borrower.youngestAge` | Age of the youngest borrower. |
| `nonOccupantBorrower` | boolean | `scenario.borrower.nonOccupant` | Whether one or more borrowers won't occupy the property as their principal residence (a non-occupying co-borrower). |
| `nonOccupantFamily` | boolean | `scenario.borrower.nonOccupantFamily` | Whether the non-occupying borrowers are family members of the occupying ones (FHA allows a higher LTV when they are). |
| `firstTimeBuyer` | boolean | `scenario.borrower.firstTimeBuyer`<br>`household.people[roles~borrower].firstTimeBuyer.value` | Whether the borrower is a first-time homebuyer. |
| `veteran` | boolean | `scenario.borrower.veteran` | Whether the borrower is a veteran or service member. |
| `profession` | enum: md, do, dds, dmd, dvm, pharmd, od, dpm, crna, jd, cpa | `scenario.borrower.profession` | The borrower's profession, for professional loan programs. |
| `careerStage` | enum: student, resident, fellow, attending | `scenario.borrower.careerStage` | The borrower's career stage, for professional loan programs. |
| `studentBorrowerType` | enum: student, parent | `scenario.student.borrowerType` | Whether the student or a parent borrows. |
| `mlaCoveredBorrower` | boolean | provided by caller (identity_check) | Covered by the Military Lending Act. |
| `newAccounts24mo` | integer | provided by caller (household) | New credit accounts in 24 months. |
| `heldProductBefore` | boolean | provided by caller (household) | Held this product before. |
| `degreeLevel` | enum: undergrad, graduate, mba, law, medical, dental, health_professions, certificate | `scenario.student.degreeLevel` | Degree level. |
| `enrollment` | enum: full_time, half_time_plus, less_than_half_time, not_enrolled | `scenario.student.enrollment` | Enrollment status. |
| `schoolId` | string | provided by caller (application) | School. |
| `eligibleDepletionAssetsCents` | cents | provided by caller (household) | Assets eligible for depletion income, after haircuts. |
| `loanAmountCents` | cents | `scenario.amountCents` | Loan amount. |
| `termMonths` | integer | `scenario.termMonths` | Term in months. |
| `purpose` | string | `scenario.purpose` | Purpose, e.g. purchase, rate_term_refi, cash_out_refi. |
| `underwritingMethod` | enum: automated, manual | `scenario.underwritingMethod` | How the loan is underwritten: by an automated underwriting system (DU, LPA, TOTAL Mortgage Scorecard) or manually. Guidelines often set ratios and score floors only for manual underwriting. |
| `usdaEligibleArea` | boolean | `scenario.usdaEligibleArea` | Whether the property is in a rural area eligible for USDA's guaranteed loans, as USDA's property eligibility map shows. A lookup the caller makes; USDA's areas are drawn on a map, not published as a table. |
| `usdaIncomeEligible` | boolean | `scenario.usdaIncomeEligible` | Whether the household's adjusted annual income is within USDA's guaranteed loan income limit for the county and household size. The registry publishes the limit (pfp:usda-guaranteed-income-2026, from 0.99.0); the caller computes the adjusted income, which counts every adult household member and takes off USDA's deductions, and compares. |
| `identityOfInterest` | boolean | `scenario.identityOfInterest` | Whether the purchase is between related parties (family members, or parties with a business relationship) or between a landlord and tenant. |
| `occupiedMonths` | integer | `scenario.occupiedMonths` | Months the borrower has occupied the subject property as their principal residence, for refinance limits that depend on it. |
| `interestOnly` | boolean | `scenario.interestOnly` | Whether the shopper wants an interest-only period. |
| `cashOutCents` | cents | `scenario.cashOutCents` | Cash to the borrower from a refinance, including non-mortgage debts and unseasoned or non-purchase-money liens paid off, as cash-out limits count it. |
| `ownFundsPct` | pct | `scenario.ownFundsPct` | The borrower's own funds toward a purchase, as a percentage of the price (or value, if lower). |
| `sellerConcessionPct` | pct | `scenario.sellerConcessionPct` | Interested-party (seller) contributions to closing costs, as a percentage of the price. |
| `seasoningMonths` | integer | `scenario.seasoningMonths` | Months since the most recent mortgage transaction on the subject property (note date to note date), for cash-out seasoning. |
| `monthsOnTitle` | integer | `scenario.monthsOnTitle` | Months a borrower has been on the subject property's title. |
| `monthsSinceListedForSale` | integer | `scenario.monthsSinceListedForSale` | Months since the subject property was last listed for sale (1200 if never). |
| `rateType` | enum: fixed, arm, variable | `scenario.rateType` | The rate wanted: fixed, adjustable (ARM), or variable, as in a product's terms.rate.type. |
| `lockDays` | integer | `scenario.lockDays` | Requested lock period, in days (from 0.101.0 a scenario can state it). |
| `purchasePriceCents` | cents | `scenario.collateral[kind=property][role=subject\|_][only].purchasePriceCents`<br>`household.assets[id=$scenario.subjectAssetId].purchasePriceCents`<br>`household.assets[kind=property][only].purchasePriceCents` | Contract purchase price. |
| `appraisedValueCents` | cents | `household.assets[id=$scenario.subjectAssetId].valuations[method=full_appraisal\|desktop_appraisal\|hybrid_appraisal\|drive_by\|field_review\|desk_review][latest:effectiveDate].valueCents`<br>`household.assets[kind=property][only].valuations[method=full_appraisal\|desktop_appraisal\|hybrid_appraisal\|drive_by\|field_review\|desk_review][latest:effectiveDate].valueCents`<br>`scenario.collateral[kind=property][role=subject\|_][only].appraisedValueCents` | Most recent appraised value of the subject property. |
| `estimatedValueCents` | cents | `scenario.collateral[kind=property][role=subject\|_][only].estimatedValueCents`<br>`household.assets[id=$scenario.subjectAssetId].valuations[method=automated_valuation_model][latest:effectiveDate].valueCents`<br>`household.assets[kind=property][only].valuations[method=automated_valuation_model][latest:effectiveDate].valueCents` | Estimated value before any appraisal. |
| `ltvValueBasisCents` | cents | derived from `purpose`, `purchasePriceCents`, `appraisedValueCents`, `estimatedValueCents` | Value LTV is measured against: purchase, lesser of price and appraisal; refinance, appraisal; before appraisal, estimate. |
| `ltv` | pct | derived from `loanAmountCents`, `ltvValueBasisCents` | Loan-to-value. |
| `cltv` | pct | derived from `loanAmountCents`, `firstLienBalanceCents`, `subordinateFinancingCents`, `ltvValueBasisCents`, `purpose` | Combined loan-to-value: the loan plus the first lien it sits behind (home equity and piggyback seconds); for a new first lien, the loan plus the financing behind it (subordinateFinancingCents: an assistance second, a piggyback, a resubordinated line). |
| `subordinateFinancingCents` | cents | `scenario.subordinateFinancingCents` | For a new first lien, the financing that will sit behind it: a down payment assistance second, a piggyback second, a resubordinated line at its balance. Absent: none (0.90.0). |
| `hcltv` | pct | provided by caller (quote) | High-credit combined loan-to-value (full HELOC limit). |
| `firstLienType` | string | `scenario.firstLien.type` | Existing first lien type. |
| `firstLienBalanceCents` | cents | `scenario.firstLien.balanceCents` | Existing first lien balance. |
| `firstLienRate` | pct | `scenario.firstLien.rate` | Existing first lien's note rate, percent, for a refinance's benefit (from 0.101.0). |
| `firstLienMonthlyPaymentCents` | cents | `scenario.firstLien.monthlyPaymentCents` | Existing first lien's monthly payment, for a refinance's benefit (from 0.101.0). |
| `firstLienRemainingTermMonths` | integer | `scenario.firstLien.remainingTermMonths` | Months left on the existing first lien (from 0.101.0). |
| `homeEquityLoansLast12mo` | integer | provided by caller (household) | Home equity loans in the past 12 months. |
| `state` | string | `scenario.geo.state` | US state (USPS code) of the property or shopper. |
| `loanLimitClass` | enum: conforming, high_balance, jumbo | derived from `loanAmountCents`, `countyFips`, `units` | Where the loan amount falls against the published limits for the county and units: at or below the conforming baseline, above it but within the county's limit (high balance), or above that (jumbo). |
| `countyFips` | string | `scenario.geo.county`<br>`household.assets[id=$scenario.subjectAssetId].fips`<br>`household.assets[kind=property][only].fips` | Five-digit county FIPS code of the property or shopper, e.g. 17031. Resolves county loan limits. |
| `geoDesignation` | string | provided by caller (lookup) | Geographic designation (LMI tract, USDA rural...). |
| `occupancy` | enum: primary, second_home, investment | `scenario.occupancy` | Occupancy. |
| `propertyType` | enum: sfr, townhome, pud, condo, coop, two_to_four_unit, manufactured, mixed_use, five_plus_unit, land | `scenario.collateral[kind=property][role=subject\|_][only].propertyType`<br>`household.assets[id=$scenario.subjectAssetId].propertyType`<br>`household.assets[kind=property][only].propertyType` | Property type, as in a product's collateral propertyTypes. |
| `propertyStatus` | enum: existing, new_complete, proposed, under_construction | provided by caller (household) | Existing, new (complete), proposed, or under construction, as in a product's collateral propertyStatuses. |
| `squareFeet` | integer | `scenario.collateral[kind=property][role=subject\|_][only].squareFeet` | Gross living area of the subject property, square feet. |
| `acres` | number | `scenario.collateral[kind=property][role=subject\|_][only].acres` | Lot size of the subject property, acres. |
| `decliningMarket` | boolean | `scenario.collateral[kind=property][role=subject\|_][only].decliningMarket` | Whether the appraisal reports the subject property in a declining market. |
| `units` | integer | `scenario.collateral[kind=property][role=subject\|_][only].units`<br>`household.assets[id=$scenario.subjectAssetId].units`<br>`household.assets[kind=property][only].units` | Units. |
| `condoReasons` | enum_set: single_entity_concentration, commercial_space, litigation, hoa_delinquency, insufficient_reserves, budget_shortfall, incomplete_project, presale_shortfall, investor_concentration, condotel, short_term_rental, critical_repairs, deferred_maintenance, special_assessment, inadequate_insurance | `scenario.collateral[kind=property][role=subject\|_][only].condo.reasons`<br>`condoProject.nonWarrantableReasons` | Non-warrantable condo reasons. |
| `condoReserveBudgetPct` | pct | `scenario.collateral[kind=property][role=subject\|_][only].condo.reserveBudgetPct`<br>`condoProject.facts.reserveBudgetPct.value` | Condo reserves as percent of budget. |
| `condoLitigationType` | enum: construction_defect, structural_safety, personal_injury, collections, other | provided by caller (condo_project) | Most serious pending condo litigation type. |
| `condotelUnitSqft` | number | provided by caller (condo_project) | Condotel unit size. |
| `condoSpecialAssessmentPct` | pct | provided by caller (condo_project) | Special assessments as percent of unit value. |
| `vehicleAgeYears` | integer | derived from `scenario.collateral[kind=vehicle][role=subject\|_][only].year`, `household.assets[id=$scenario.subjectAssetId].year` | Vehicle age. |
| `vehicleMileage` | integer | `scenario.collateral[kind=vehicle][role=subject\|_][only].mileage`<br>`household.assets[id=$scenario.subjectAssetId].mileage.value` | Vehicle mileage. |
| `vehicleEquityCents` | cents | provided by caller (household) | Vehicle value less liens. |
| `vehicleOwnership` | enum: owned_free_and_clear, owned_with_lien, leased | `scenario.collateral[kind=vehicle][role=subject\|_][only].ownership` | Owned free and clear, owned with lien, or leased. |
| `vehicleType` | enum: car, truck, suv, motorcycle, rv, ev | `scenario.collateral[kind=vehicle][role=subject\|_][only].vehicleType`<br>`household.assets[id=$scenario.subjectAssetId].vehicleType` | Vehicle type. |
| `vehicleCondition` | enum: new, used, certified_pre_owned | `scenario.collateral[kind=vehicle][role=subject\|_][only].condition` | New, used, or certified pre-owned. |
| `vehicleSellerType` | enum: dealer, private_party | `scenario.collateral[kind=vehicle][role=subject\|_][only].sellerType` | Who is selling the vehicle. |
| `vehicleTitleStatus` | enum: clean, salvage, rebuilt | `scenario.collateral[kind=vehicle][role=subject\|_][only].titleStatus`<br>`household.assets[id=$scenario.subjectAssetId].titleStatus` | The vehicle's title status. |
| `vehicleValueCents` | cents | `scenario.collateral[kind=vehicle][role=subject\|_][only].valueCents`<br>`household.assets[id=$scenario.subjectAssetId].valuations[latest:effectiveDate].valueCents` | The vehicle's value. |
| `vehicleLtv` | pct | derived from `loanAmountCents`, `vehicleValueCents` | Loan amount over the vehicle's value. |
| `vesselLengthFt` | number | `scenario.collateral[kind=vessel][role=subject\|_][only].lengthFt` | Vessel length. |
| `vesselAgeYears` | integer | derived from `scenario.collateral[kind=vessel][role=subject\|_][only].year` | Vessel age. |
| `vesselType` | enum: powerboat, sailboat, pontoon, personal_watercraft, yacht | `scenario.collateral[kind=vessel][role=subject\|_][only].vesselType` | Vessel type. |
| `vesselCondition` | enum: new, used | `scenario.collateral[kind=vessel][role=subject\|_][only].condition` | New or used. |
| `vesselSellerType` | enum: dealer, private_party, broker | `scenario.collateral[kind=vessel][role=subject\|_][only].sellerType` | Who is selling the vessel. |
| `vesselRegistration` | enum: state_titled, uscg_documented | `scenario.collateral[kind=vessel][role=subject\|_][only].registration` | State titled or Coast Guard documented. |
| `vesselValueCents` | cents | `scenario.collateral[kind=vessel][role=subject\|_][only].valueCents` | The vessel's value. |
| `vesselLtv` | pct | derived from `loanAmountCents`, `vesselValueCents` | Loan amount over the vessel's value. |
| `homeAgeYears` | integer | derived from `scenario.collateral[kind=manufactured_home][role=subject\|_][only].year` | Manufactured home age. |
| `landArrangement` | enum: owned_land, family_land, leased_lot, land_lease_community | `scenario.collateral[kind=manufactured_home][role=subject\|_][only].landArrangement` | Manufactured home land arrangement. |
| `titling` | enum: personal_property, real_property | `scenario.collateral[kind=manufactured_home][role=subject\|_][only].titling` | Manufactured home titling. |
| `homeSections` | enum: single, multi | `scenario.collateral[kind=manufactured_home][role=subject\|_][only].sections` | Single- or multi-section manufactured home. |
| `homeSaleType` | enum: new_from_retailer, used_retailer, used_private, in_place_refinance | `scenario.collateral[kind=manufactured_home][role=subject\|_][only].saleType` | How the manufactured home is being bought, or refinanced in place. |
| `homeValueCents` | cents | `scenario.collateral[kind=manufactured_home][role=subject\|_][only].valueCents` | The manufactured home's value. |
| `homeLtv` | pct | derived from `loanAmountCents`, `homeValueCents` | Loan amount over the manufactured home's value. |
| `businessAssetTypes` | enum_set: equipment, inventory, receivables, commercial_real_estate, intangible, blanket_lien | `scenario.collateral[kind=business_assets][role=subject\|additional\|_][only].types` | The kinds of business assets offered as collateral. |
| `pledgedAccountType` | enum: savings, cd, share, share_certificate | `scenario.collateral[kind=account][role=subject\|additional\|_][only].wrapper` | The kind of deposit account pledged as collateral. |
| `pledgedBalanceCents` | cents | `scenario.collateral[kind=account][role=subject\|additional\|_][only].balanceCents` | The balance of the deposit account pledged as collateral. |
| `depositLtv` | pct | derived from `loanAmountCents`, `pledgedBalanceCents` | Loan amount (or credit line) over the pledged deposit's balance. |
| `installerId` | string | provided by caller (application) | Installer. |
| `equipmentType` | string | provided by caller (application) | Financed equipment type. |
| `businessAgeMonths` | integer | `scenario.business.ageMonths` | Business age. |
| `naics` | string | `scenario.business.naics` | NAICS code. |
| `annualRevenueCents` | cents | `scenario.business.annualRevenueCents` | Annual revenue. |
| `businessEmployees` | integer | `scenario.business.employees` | The business's employees, with its affiliates' (SBA counts the average over the last 24 months, part-time and temporary staff included: 13 CFR 121.106). |
| `businessMeetsSizeStandard` | boolean | `scenario.business.meetsSizeStandard` | Whether the business, with its affiliates, is within SBA's size standard (receipts or employees) for its primary NAICS industry in 13 CFR 121.201: the caller's lookup in SBA's table. |
| `businessTangibleNetWorthCents` | cents | `scenario.business.tangibleNetWorthCents` | The business's tangible net worth, with its affiliates', for SBA's alternative size standard (13 CFR 121.301(b)(2)). |
| `businessNetIncomeCents` | cents | `scenario.business.avgNetIncomeCents` | The business's average net income after federal income taxes (excluding carry-over losses) over its last two completed fiscal years, with its affiliates', for SBA's alternative size standard (13 CFR 121.301(b)(2)). |
| `businessOccupancyPct` | pct | `scenario.business.occupancyPct` | The share of the financed building's rentable property the business itself will occupy and use, percent (SBA: at least 51 for an existing building, 60 for new construction, 13 CFR 120.131). |
| `businessNewConstruction` | boolean | `scenario.business.newConstruction` | Whether the SBA financing builds a new building (true) rather than buying, renovating or rebuilding an existing one (false), which sets the owner-occupancy minimum. |
| `businessPropertyType` | enum: office, retail, industrial, warehouse, restaurant, hospitality, medical, fuel_station, mixed_use, land, other | `scenario.business.propertyType` | The kind of commercial property the business is financing for its own use, as in an SBA product's realEstate.propertyTypes. |
| `businessSpecialPurposeProperty` | boolean | `scenario.business.specialPurposeProperty` | Whether the project acquires, builds, converts or expands a limited or single purpose building, which raises a 504 borrower's contribution (13 CFR 120.910(a)(2)). |
| `quoteNoteRate` | pct | `quote.detail.noteRate` | Quoted note rate. |
| `quoteApr` | pct | `quote.detail.apr` | Quoted APR. |
| `quoteDiscountPoints` | number | `quote.detail.discountPoints` | Quoted discount points. |
| `quoteTotalLoanCostsCents` | cents | `quote.detail.totalLoanCostsCents` | Quoted total loan costs. |
| `balanceCents` | cents | `scenario.amountCents` | Deposit balance: the amount to deposit. |
| `depositAccountType` | enum: checking, savings, money_market, cd | `scenario.vertical` | The kind of deposit account wanted; a deposit scenario's vertical. |
| `directDepositCents` | cents | derived from `household.transactions` | Average monthly direct deposits (payroll, benefits) over the last 3 whole months. |
| `avgMonthlyDepositsCents` | cents | derived from `household.transactions`, `incomeDocMonths` | Average monthly income deposits, excluding transfers between own accounts; over incomeDocMonths (default 12). |
| `spendByCategoryCents` | cents_map | derived from `household.transactions` | Annualized purchases net of refunds, by spend category (MCC, then aggregator category). For calculators, not rules. |
| `nsfCount12mo` | integer | derived from `household.transactions` | Overdraft and NSF fees in the last 12 whole months. |
| `recurringDebtPaymentsCents` | cents | derived from `household.transactions` | Average monthly recurring payments to lenders over the last 3 whole months. |
| `balanceLowCents` | cents | derived from `household.transactions` | Lowest running balance in the last 3 whole months, when sources report balances. |

## Message codes

| Code | Meaning |
| --- | --- |
| `eligibility.state_not_offered` | The product isn't offered in this state. |
| `eligibility.occupancy_not_allowed` | The product doesn't allow this occupancy. |
| `eligibility.property_type_not_allowed` | The product doesn't allow this property type. |
| `eligibility.purpose_not_allowed` | The product doesn't allow this purpose. |
| `eligibility.residency_not_allowed` | The product doesn't allow this residency. |
| `eligibility.units_out_of_range` | The property has more or fewer units than the product allows. |
| `eligibility.credit_event_too_recent` | A credit event (bankruptcy, foreclosure, short sale...) is more recent than the product's waiting period allows. |
| `eligibility.housing_history_not_met` | More late housing payments than the product allows. |
| `eligibility.reserves_below_min` | Reserves are below the product's minimum. |
| `eligibility.interest_only_not_offered` | The shopper wants an interest-only period the product doesn't offer. |
| `eligibility.rate_type_not_offered` | The product has a different rate type (fixed, ARM, or variable) from the one the shopper wants. |
| `eligibility.score_below_min` | Credit score is below the product's minimum. |
| `eligibility.score_model_not_accepted` | The credit score is from a model the product doesn't accept. |
| `eligibility.dti_above_max` | Debt-to-income is above the product's maximum. |
| `eligibility.ltv_above_max` | Loan-to-value is above the product's maximum. |
| `eligibility.cltv_above_max` | Combined loan-to-value is above the product's maximum. |
| `eligibility.amount_out_of_range` | The amount is outside the product's range. |
| `eligibility.account_type_not_offered` | The product is a different kind of deposit account. |
| `eligibility.term_not_offered` | The product's term is different. |
| `eligibility.below_min_deposit` | The deposit is below the minimum to open the account. |
| `eligibility.not_checked` | A term the screener doesn't check: shown for information, never a reason to fail. |
| `eligibility.no_score_not_accepted` | A borrower has no credit score, and the product needs one. |
| `eligibility.no_score_conditions` | A borrower has no credit score; the product accepts that on its conditions (nontraditional credit or foreign credit letters). |
| `eligibility.qualifier_not_met` | The borrower doesn't meet a program requirement (profession, first-time buyer, veteran, age, business age, degree, enrollment). |
| `eligibility.collateral_not_eligible` | The collateral isn't a kind the product takes (type, condition, title, seller, registration, length, land, first lien). |
| `eligibility.collateral_too_old` | The collateral is older than the product allows. |
| `eligibility.mileage_above_max` | The vehicle's mileage is above the product's maximum. |
| `eligibility.line_not_offered` | The policy is a different line of insurance. |
| `eligibility.coverage_not_offered` | The policy doesn't offer a coverage the shopper wants. |
| `eligibility.coverage_out_of_range` | A coverage limit or deductible the shopper wants is outside what the policy offers. |
| `eligibility.subject_count_out_of_range` | The policy doesn't cover this many drivers or vehicles. |
| `eligibility.risk_not_accepted` | The carrier doesn't write this risk (property type, construction, roof age, claims). |
| `eligibility.membership_required` | Opening the product requires membership; the shopper should confirm they're eligible. |
| `eligibility.rule_ineligible` | A product rule makes this scenario ineligible. |
| `eligibility.rule_cap` | A product rule caps this scenario. |
| `eligibility.currency_mismatch` | The product is in a different currency from the scenario, so amounts can't be compared. |
| `eligibility.cap_exceeded` | The scenario exceeds a cap a product rule applies. |
| `eligibility.needs_field` | A value needed to decide is missing. |
| `eligibility.limit_unknown` | No published limit table covers this county, unit count, and date, so the amount can't be checked. |
| `eligibility.concessions_reduce_price` | Interested-party contributions above the product's limit were taken off the price before LTV was measured. |
| `eligibility.value_is_estimate` | A decision used an estimated value, not an appraisal. |
| `eligibility.third_party_terms` | The program's terms were published by someone other than the program's administrator, from its public information; confirm them with the administrator (0.84.0). |
| `eligibility.program_not_open` | The program isn't taking reservations now: it's paused, closed to new buyers, or its funds are spent (0.83.0). |
| `mandate.required` | This operation needs a signed mandate. |
| `mandate.invalid_signature` | The mandate's signature doesn't verify. |
| `mandate.expired` | The mandate has expired. |
| `mandate.wrong_type` | The mandate is the wrong type for this operation. |
| `mandate.scope_mismatch` | The mandate doesn't cover this provider, quote, or data. |
| `mandate.human_required` | This step needs the person present. |
| `mandate.constraint_violation` | The result is outside the limits the person set. |
| `mandate.revoked` | The person withdrew this consent. |
| `consent.revoked` | Consent for this application was withdrawn; no further data can be shared or used. |
| `disclosure.must_present` | Required disclosures must be shown to the person and acknowledged first. |
| `human.required` | A step must be completed by the person. |
| `quote.expired` | The quote's price is no longer valid. |
| `application.invalid_transition` | That status change isn't allowed from the current status. |
| `request.not_fulfilled` | The fulfillment doesn't satisfy the request. |
| `request.invalid_transition` | That request can't move to that status. |
| `request.attestation_required` | The person must attest to this exact explanation. |
| `operation.refused` | The operation was refused; the content says why. |
