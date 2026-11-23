"""Generates transaction fixtures and their expected derived values, computed independently of the TypeScript engine."""
import json
ASOF="2026-11-17"
def months_before(asof,n):
    y,m=int(asof[:4]),int(asof[5:7]); out=[]
    for i in range(n,0,-1):
        mm=m-1-i; yy=y+(mm//12); mm=mm%12+1; out.append(f"{yy}-{mm:02d}")
    return out
ALL=months_before(ASOF,24)
seq=[0]
def tx(acct, amt, d, typ, direction, desc, **kw):
    seq[0]+=1
    t={"id":f"example:tx-{seq[0]}","accountId":acct,"amountCents":amt,"direction":direction,"date":d,"type":typ,"description":desc,"source":{"kind":"manual"}}
    t.update(kw); return t
def person(pid): return {"id":pid,"roles":["borrower"],"attributes":[]}
def acct(aid, family, wrapper, hid):
    return {"id":aid,"holderIds":[hid],"institutionId":"example:inst_first_bank","family":family,"wrapper":wrapper,
            "balanceCents":{"value":500000,"asOf":"2026-11-01","recordedAt":"2026-11-01T00:00:00Z","source":{"kind":"linked_account"},"verification":{"status":"verified","verifiedAt":"2026-11-01T00:00:00Z"}},
            "sync":{"source":"plaid","lastSyncedAt":"2026-11-16T00:00:00Z"}}
# A: W-2 earner
A=[]; CHK="example:acct_chk_a"; bal=[500000]
def post(t):
    if t["accountId"]==CHK and t.get("status","posted")=="posted":
        bal[0] += t["amountCents"] if t["direction"]=="credit" else -t["amountCents"]; t["runningBalanceCents"]=bal[0]
    A.append(t)
for ym in ALL:
    post(tx(CHK,310000,f"{ym}-01","deposit","credit","ACME CORP PAYROLL",counterparty={"kind":"employer","name":"Acme Corp"},recurring={"frequency":"semimonthly","groupId":"payroll"}))
    post(tx(CHK,240000,f"{ym}-03","payment","debit","RENT",counterparty={"kind":"person","name":"Landlord"},recurring={"frequency":"monthly","groupId":"rent"}))
    post(tx(CHK,45000,f"{ym}-05","payment","debit","AUTO LOAN PAYMENT",counterparty={"kind":"financial_institution","name":"Example Auto Finance"},recurring={"frequency":"monthly","groupId":"auto"}))
    post(tx(CHK,50000,f"{ym}-10","transfer","credit","TRANSFER FROM SAVINGS",counterparty={"kind":"own_account"}))
    post(tx(CHK,310000,f"{ym}-15","deposit","credit","ACME CORP PAYROLL",counterparty={"kind":"employer","name":"Acme Corp"},recurring={"frequency":"semimonthly","groupId":"payroll"}))
    post(tx(CHK,150000,f"{ym}-20","payment","debit","CARD PAYMENT",counterparty={"kind":"financial_institution","name":"Example Card"},recurring={"frequency":"monthly","groupId":"card"}))
    post(tx(CHK,180000,f"{ym}-25","withdrawal","debit","ATM WITHDRAWAL"))
    post(tx(CHK,200,f"{ym}-28","interest","credit","INTEREST PAID"))
post(tx(CHK,3500,"2026-03-12","fee","debit","NSF FEE",feeKind="nsf"))
post(tx(CHK,3500,"2025-06-12","fee","debit","OVERDRAFT FEE",feeKind="overdraft"))
post(tx(CHK,9999,"2026-11-02","purchase","debit","PENDING COFFEE",status="pending"))
hhA={"id":"example:hh_w2","people":[person("example:pa")],"income":[],"assets":[],"accounts":[acct(CHK,"deposit","checking","example:pa")],"transactions":A}
# B: self-employed, business checking, growing revenue
B=[]; BIZ="example:acct_biz_b"
for i,ym in enumerate(ALL):
    B.append(tx(BIZ,800000+(i%6)*100000+i*20000,f"{ym}-07","deposit","credit","CLIENT PAYMENT",counterparty={"kind":"other","name":f"Client {i%4}"}))
    B.append(tx(BIZ,150000+(i%3)*25000,f"{ym}-21","deposit","credit","CLIENT PAYMENT",counterparty={"kind":"other","name":"Client X"}))
    B.append(tx(BIZ,300000,f"{ym}-25","transfer","debit","OWNER DRAW",counterparty={"kind":"own_account"}))
B.append(tx(BIZ,20000,"2026-04-09","refund","credit","VENDOR REFUND"))
hhB={"id":"example:hh_self","people":[person("example:pb")],"income":[],"assets":[],"accounts":[acct(BIZ,"deposit","checking","example:pb")],"transactions":B}
# C: card spender
C=[]; CARD="example:acct_card_c"
for i,ym in enumerate(ALL):
    C.append(tx(CARD,60000,f"{ym}-04","purchase","debit","GROCER",merchant={"name":"Grocer","mcc":"5411"}))
    C.append(tx(CARD,40000,f"{ym}-09","purchase","debit","BISTRO",merchant={"name":"Bistro","mcc":"5812"}))
    C.append(tx(CARD,15000,f"{ym}-12","purchase","debit","FUEL",merchant={"name":"Fuel","mcc":"5541"}))
    C.append(tx(CARD,50000,f"{ym}-18","purchase","debit","GENERAL STORE",merchant={"name":"General","mcc":"5999"}))
    C.append(tx(CARD,10000,f"{ym}-22","purchase","debit","TAQUERIA",category={"scheme":"plaid_pfc","code":"FOOD_AND_DRINK_RESTAURANT"},source={"kind":"plaid"}))
    if i%2==0: C.append(tx(CARD,30000,f"{ym}-26","purchase","debit","AIRLINE",merchant={"name":"Air","mcc":"4511"}))
C.append(tx(CARD,5000,"2026-05-10","refund","credit","BISTRO REFUND",merchant={"name":"Bistro","mcc":"5812"}))
hhC={"id":"example:hh_card","people":[person("example:pc")],"income":[],"assets":[],"accounts":[acct(CARD,"financing","card","example:pc")],"transactions":C}
# independent expected values
def inm(t,ms): return t.get("status","posted")=="posted" and t["date"][:7] in ms
def avg(total,n): return int(total/n+0.5)
def deposits(txs,n): ms=months_before(ASOF,n); return avg(sum(t["amountCents"] for t in txs if inm(t,ms) and t["direction"]=="credit" and t["type"]=="deposit" and t.get("counterparty",{}).get("kind")!="own_account"),n)
def direct(txs): ms=months_before(ASOF,3); return avg(sum(t["amountCents"] for t in txs if inm(t,ms) and t["type"]=="deposit" and t["direction"]=="credit" and t.get("counterparty",{}).get("kind") in ("employer","government")),3)
def nsf(txs): ms=months_before(ASOF,12); return sum(1 for t in txs if inm(t,ms) and t["type"]=="fee" and t.get("feeKind") in ("nsf","overdraft"))
def debt(txs): ms=months_before(ASOF,3); return avg(sum(t["amountCents"] for t in txs if inm(t,ms) and t["direction"]=="debit" and t["type"]=="payment" and t.get("recurring") and t.get("counterparty",{}).get("kind")=="financial_institution"),3)
def low(txs): ms=months_before(ASOF,3); v=[t["runningBalanceCents"] for t in txs if inm(t,ms) and "runningBalanceCents" in t]; return min(v) if v else None
CAT={"5411":"groceries","5812":"dining","5541":"gas","4511":"airfare"}
def spend(txs):
    ms=months_before(ASOF,12); by={}
    for t in txs:
        if not inm(t,ms): continue
        s=1 if t["type"]=="purchase" else -1 if t["type"]=="refund" else 0
        if not s: continue
        mcc=t.get("merchant",{}).get("mcc")
        c=CAT.get(mcc,"everything_else") if mcc else ("dining" if t.get("category",{}).get("code","").startswith("FOOD_AND_DRINK_") else "everything_else")
        by[c]=by.get(c,0)+s*t["amountCents"]
    return {k:max(0,v) for k,v in by.items()}
derived=[
 {"name":"W-2 earner","household":"example:hh_w2","asOf":ASOF,"expect":{"directDepositCents":direct(A),"avgMonthlyDepositsCents":deposits(A,12),"nsfCount12mo":nsf(A),"recurringDebtPaymentsCents":debt(A),"balanceLowCents":low(A)}},
 {"name":"Self-employed, 12 months of statements","household":"example:hh_self","asOf":ASOF,"inputs":{"incomeDocMonths":12},"expect":{"avgMonthlyDepositsCents":deposits(B,12),"directDepositCents":0,"nsfCount12mo":0}},
 {"name":"Self-employed, 24 months of statements","household":"example:hh_self","asOf":ASOF,"inputs":{"incomeDocMonths":24},"expect":{"avgMonthlyDepositsCents":deposits(B,24)}},
 {"name":"Card spender","household":"example:hh_card","asOf":ASOF,"expect":{"spendByCategoryCents":spend(C)}},
]
h=json.load(open('conformance/household.json'))
h['valid']=[c for c in h['valid'] if c['name'] not in ('w2Earner','selfEmployedBankStatements','cardSpender')]
h['valid'] += [{"name":"w2Earner","record":hhA},{"name":"selfEmployedBankStatements","record":hhB},{"name":"cardSpender","record":hhC}]
json.dump(h,open('conformance/household.json','w'),indent=1,ensure_ascii=False)
json.dump(derived,open('conformance/derived.json','w'),indent=2)
good=[A[0],A[3],[t for t in A if t["type"]=="fee"][0],C[0],C[4],C[-1]]
trade={"id":"example:tx-trade","accountId":"example:acct_brokerage","amountCents":2468750,"direction":"debit","date":"2026-11-03","type":"trade","description":"BUY 25,000 UST","instrument":{"instrumentId":"example:ust-tips","quantity":25000,"price":98.75},"source":{"kind":"fdx"}}
t3={**trade,"id":"example:b3"}; t3.pop("instrument")
bad=[{"name":"deposit as a debit","record":{**A[0],"id":"example:b1","direction":"debit"}},
     {"name":"fee kind on a purchase","record":{**C[0],"id":"example:b2","feeKind":"nsf"}},
     {"name":"trade without its instrument","record":t3},
     {"name":"negative amount","record":{**C[0],"id":"example:b4","amountCents":-60000}},
     {"name":"three-digit MCC","record":{**C[0],"id":"example:b5","merchant":{"mcc":"541"}}}]
json.dump({"valid":[{"name":f"tx{i}","record":t} for i,t in enumerate(good)]+[{"name":"trade","record":trade}],"invalid":bad},open('conformance/transaction.json','w'),indent=2)
for d in derived: print(d["name"], d["expect"])

# card rewards for the card spender, computed independently from the rewardsCard fixture
fin=json.load(open('conformance/financing-product.json'))
card=next(c['record'] for c in fin['valid'] if c['name']=='rewardsCard')['extension']['rewards']
per={"month":12,"quarter":4,"year":1}
units=0.0
for cat,cents in spend(C).items():
    rule=next((e for e in card['earn'] if e['category']==cat and not e.get('rotating')),None)
    dollars=cents/100
    if not rule: u=dollars*card['baseMultiplier']
    elif rule.get('cap'):
        capd=rule['cap']['spendCents']/100*per[rule['cap']['period']]
        u=min(dollars,capd)*rule['multiplier']+max(0,dollars-capd)*rule.get('afterCapMultiplier',card['baseMultiplier'])
    else: u=dollars*rule['multiplier']
    units+=u
cpu=1 if card['currency']=='cash' else max([r.get('centsPerUnit',0) for r in card['redemptions']]+[0])
rewards=[{"name":"Card spender on rewardsCard","household":"example:hh_card","asOf":ASOF,"card":"rewardsCard","expect":{"units":round(units,2),"valueCents":int(units*cpu+0.5)}}]
json.dump(rewards,open('conformance/card-rewards.json','w'),indent=2)
print(rewards)
