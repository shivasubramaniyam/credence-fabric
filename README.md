# Credence Fabric — Multi-Bank Invoice Factoring on Hyperledger Fabric

A complete, end-to-end **multi-bank invoice factoring** platform built with **Hyperledger Fabric** (TypeScript Chaincode + Private Data Collections), an **Express + Fabric Gateway API**, and a **monochrome React + TypeScript frontend**.

This guide is written for someone new to both this repository and Hyperledger Fabric. By the end, you will understand the business problem, how every layer talks to each other, how the blockchain guarantees privacy and prevents fraud, and how Docker and `fabric-samples` power the local network.

---

## 1. The Problem This Project Solves

### What is Invoice Factoring?
When a **Supplier** sells goods to a **Buyer** on 60-day payment terms, the Supplier often cannot wait 60 days for cash. Instead, the Supplier sells (factors) that unpaid invoice to a **Bank** at a small discount (e.g., 2%) to receive cash immediately. Later, when the Buyer pays, the Bank collects the full amount and settles the invoice.

### What is Double-Financing Fraud?
A dishonest Supplier could take the **same invoice** (`INV-2026-001` for `$50,000`) and submit it to **Bank A** and **Bank B** at the same time to get paid twice.

### Why Not Just Use a Normal Database?
If one company owned the entire platform and everyone trusted that company, a regular database (like PostgreSQL) would be enough.

In real multi-bank trade finance, **Bank A and Bank B are competitors**:
- Bank A refuses to let Bank B see its clients, invoice amounts, or discount rates (`1.9%`).
- Neither bank wants the other bank—or a single third-party server—to control the database or silently alter deal records.

**Hyperledger Fabric solves this with two data layers:**
1. **Public Channel State (Shared Truth):** Every organization sees a SHA-256 **fingerprint (hash)** of each invoice and its lifecycle status (`OPEN`, `SUBMITTED`, `PARTIAL`, `FINANCED`, `REJECTED`, `SETTLED`). If the Supplier tries to submit the same invoice twice, the chaincode rejects it with `DOUBLE_FINANCING_BLOCKED`.
2. **Private Data Collections (Confidential Deals):** The actual invoice commercial terms (`invoiceNumber`, `supplierName`, `buyerName`, `amount`, `discountRate`) and competing bank quotes live inside **Private Data Collections (PDCs)** shared peer-to-peer **only** between the Supplier and the specific Bank. The other bank is cryptographically blocked from reading it (`403 Forbidden`).

---

## 2. Organizations & Network Topology

| MSP ID | Role | Peer Container | gRPC Port | Private Collection |
| :--- | :--- | :--- | :--- | :--- |
| `Org1MSP` | **Supplier** | `peer0.org1.example.com` | `localhost:7051` | Member of both Bank A & Bank B PDCs |
| `Org2MSP` | **Bank A** | `peer0.org2.example.com` | `localhost:9051` | `collectionSupplierBankA` (`Org1MSP` + `Org2MSP`) |
| `Org3MSP` | **Bank B** | `peer0.org3.example.com` | `localhost:11051` | `collectionSupplierBankB` (`Org1MSP` + `Org3MSP`) |

```mermaid
flowchart LR
    UI["React Frontend<br/>(Monochrome UI)"] -->|"HTTP + x-org-msp + SSE"| API["Express API<br/>(port 4000)"]
    API -->|"@hyperledger/fabric-gateway<br/>gRPC + TLS"| P1["peer0.org1<br/>(Supplier)"]
    API -->|"@hyperledger/fabric-gateway<br/>gRPC + TLS"| P2["peer0.org2<br/>(Bank A)"]
    API -->|"@hyperledger/fabric-gateway<br/>gRPC + TLS"| P3["peer0.org3<br/>(Bank B)"]

    P1 <-->|"PDC: collectionSupplierBankA"| P2
    P1 <-->|"PDC: collectionSupplierBankB"| P3
    P1 --- ORD["orderer.example.com<br/>(Raft Ordering Service)"]
    P2 --- ORD
    P3 --- ORD
```

---

## 3. Repository Structure

```text
credence-fabric/
├── chaincode/                     # Hyperledger Fabric Smart Contract (TypeScript)
│   ├── src/
│   │   ├── index.ts               # Exports FactoringContract to fabric-chaincode-node
│   │   ├── invoice.ts             # PublicInvoiceRecord, PrivateInvoiceDetails, PrivateBankQuote
│   │   └── factoringContract.ts   # All on-chain transactions & queries
│   ├── test/
│   │   └── factoringContract.test.js  # Node unit tests (mocked Fabric stub)
│   ├── collections_config.json    # PDC access rules (memberOnlyRead / memberOnlyWrite)
│   ├── package.json               # build & test scripts
│   └── tsconfig.json
│
├── api/                           # Backend REST + SSE Server (Express 5 + TypeScript)
│   ├── src/
│   │   ├── config/env.ts          # Env config & Org1/Org2/Org3 peer/cert paths
│   │   ├── fabric/
│   │   │   ├── fabricProvider.ts  # IFabricClient interface & mode factory
│   │   │   ├── gatewayClient.ts   # Real @hyperledger/fabric-gateway + event stream
│   │   │   └── mockLedgerClient.ts# In-memory simulator (FABRIC_MODE=mock)
│   │   ├── middleware/
│   │   │   ├── requestContext.ts  # Request ID, x-org-msp resolution, tx timing logs
│   │   │   └── errorHandler.ts    # Global error formatting
│   │   ├── services/factoringService.ts # Validation, portfolio math & logging
│   │   ├── routes/invoiceRoutes.ts# REST endpoints + GET /api/events (SSE)
│   │   ├── utils/logger.ts        # Structured JSON logger + ring buffer
│   │   ├── utils/errors.ts        # AppError hierarchy + Fabric error mapper
│   │   ├── app.ts                 # Express app wiring
│   │   └── server.ts              # HTTP listener & graceful shutdown
│   └── package.json
│
└── frontend/                      # React 19 + TypeScript + Vite Dashboard
    └── src/
        ├── api/factoringApi.ts    # Typed fetch wrapper (sends x-org-msp header)
        ├── state/
        │   ├── useFactoring.ts    # Context & state types
        │   └── FactoringContext.tsx # Reducer store + SSE EventSource listener
        ├── components/
        │   ├── HeaderBar.tsx      # Org switcher, Live Stream indicator, White/Black toggle
        │   ├── PortfolioBar.tsx   # Org-scoped exposure, settled volume & counts
        │   ├── SubmitInvoicePanel.tsx # Direct vs Blind RFQ + Buyer Attestation toggle
        │   ├── PublicLedgerTable.tsx  # Shared hashes, mode, funded %, attestation status
        │   ├── PrivateCollectionInspector.tsx # PDC viewer, quotes, split finance, settle
        │   └── TransactionAuditLog.tsx # Live structured API/Fabric log stream
        ├── index.css              # Pure white & black theme, 4px radius, smooth transitions
        └── App.tsx
```

---

## 4. Deep Dive: How the Blockchain Layer Works

### A. Deterministic Invoice Hashing (Double-Financing Guard)
In [factoringContract.ts](file:///home/shivasubramaniyams/Projects/blockchain/credence-fabric/chaincode/src/factoringContract.ts), `computeHash` normalizes:
```text
SHA-256( INVOICE_NUMBER | SUPPLIER_NAME | BUYER_NAME | AMOUNT_TO_2_DECIMALS )
```
- Including `SUPPLIER_NAME` prevents false collisions if two unrelated suppliers happen to generate `INV-001` for the same buyer and amount.
- Before storing a new invoice, `SubmitInvoice` checks `ctx.stub.getState(invoiceHash)`. Unless a previous submission was `REJECTED`, any duplicate throws `DOUBLE_FINANCING_BLOCKED`.

### B. Transient Data vs. Normal Transaction Arguments
When you call a normal Fabric transaction with arguments (`Args`), **those arguments are written in plaintext into the blockchain transaction payload on every peer** (including peers that shouldn't see them!).

To keep invoice amounts and buyer names confidential:
1. The API sends the JSON payload inside **`transientData`** (`invoice_data`), not `arguments`.
2. `SubmitInvoice` reads it via `ctx.stub.getTransient().get("invoice_data")`.
3. Only the authorized endorsing peers receive that transient map, write the JSON into the Private Data Collection (`putPrivateData`), and record **only the hash** of the private data on the public block.

### C. Private Data Collections (`collections_config.json`)
[collections_config.json](file:///home/shivasubramaniyams/Projects/blockchain/credence-fabric/chaincode/collections_config.json) defines two collections:
- `collectionSupplierBankA`: `OR('Org1MSP.member', 'Org2MSP.member')`
- `collectionSupplierBankB`: `OR('Org1MSP.member', 'Org3MSP.member')`

Both set:
- `"memberOnlyRead": true` — Fabric automatically rejects read queries from non-member peers (e.g., `Org3MSP` trying to read `collectionSupplierBankA` fails with a read-access permission error, mapped by the API to HTTP `403`).
- `"memberOnlyWrite": true` — Only members of that collection can write to it.

### D. State-Based Endorsement (SBE)
By default, a Fabric channel uses a channel-wide endorsement policy (e.g., `MAJORITY` of orgs). For `DIRECT` invoices (and accepted RFQ quotes), `FactoringContract` sets a **key-level endorsement policy** using `KeyEndorsementPolicy`:
```ts
const ep = new KeyEndorsementPolicy();
ep.addOrgs("MEMBER", "Org1MSP", targetBankMSP);
await ctx.stub.setStateValidationParameter(invoiceHash, ep.getPolicy());
```
This tells Fabric's peer validation layer: *"Any future update to this specific `invoiceHash` key MUST be endorsed by both the Supplier (`Org1MSP`) and the assigned Bank (`Org2MSP` or `Org3MSP`)."*

### E. Why CouchDB?
Fabric supports two peer state databases: LevelDB (key-value only) and **CouchDB** (JSON document store).
Because `GetAllPublicHashes` and `GetPublicHashesPaginated` execute JSON selector queries (`{ selector: { docType: "publicInvoice" } }`), the network must run with CouchDB (`-s couchdb`).

### F. Chaincode Events & Real-Time UI Updates
Every write transaction emits a Fabric event via `ctx.stub.setEvent(...)`:
`InvoiceSubmitted`, `InvoiceRFQOpened`, `BuyerConfirmed`, `BankQuoteSubmitted`, `BankQuoteAccepted`, `InvoiceFinanced`, `InvoiceRejected`, `InvoiceSettled`.

`GatewayFabricClient` subscribes via `network.getChaincodeEvents('factoring')`, and the Express API streams these events to the browser over Server-Sent Events (`GET /api/events`).

---

## 5. End-to-End Business Flows

### Flow 1: Direct Submission, Privacy Enforcement & Settlement
```mermaid
sequenceDiagram
    actor User as Browser (Org Switcher)
    participant API as Express API
    participant P1 as Org1 Peer (Supplier)
    participant P2 as Org2 Peer (Bank A)
    participant P3 as Org3 Peer (Bank B)

    User->>API: POST /api/invoices (x-org-msp: Org1MSP, targetBankMSP: Org2MSP)
    API->>P1: SubmitInvoice (transient: invoice_data)
    P1-->>P2: Endorse & replicate PDC (collectionSupplierBankA)
    Note over P1,P3: Only SHA-256 hash + status=SUBMITTED go to public ledger

    User->>API: GET /api/invoices/private/collectionSupplierBankA/:hash (x-org-msp: Org3MSP)
    API->>P3: Evaluate GetPrivateInvoice
    P3-->>API: Denied by memberOnlyRead
    API-->>User: 403 FORBIDDEN

    User->>API: POST /api/invoices/:hash/finance (x-org-msp: Org2MSP)
    API->>P2: Submit FinanceInvoice (100%)
    Note over P1,P3: Public status becomes FINANCED (blocks Org3 double-financing)
```

### Flow 2: Blind Multi-Bank RFQ & Syndicated Co-Financing
1. **Open Blind RFQ**: Supplier (`Org1MSP`) submits an invoice with `mode: "RFQ"`. Private details are written to **both** Bank A and Bank B PDCs, and public status is `OPEN`.
2. **Competing Blind Quotes**: Bank A (`Org2MSP`) and Bank B (`Org3MSP`) each submit private quotes (`SubmitBankQuote`) stored under `quote_<invoiceHash>` inside **their own** PDC. Neither bank can read the other's quote.
3. **Winner Selection OR Syndicated Split**:
   - **Single Winner**: Supplier (`Org1MSP`) calls `AcceptBankQuote` to lock the invoice to one bank (`SUBMITTED`).
   - **Syndicated Split**: Multiple banks can co-finance the same `OPEN` / `PARTIAL` invoice by passing `sharePercent` (e.g., Bank A funds `60%` → `PARTIAL`, Bank B funds `40%` → `FINANCED`). Any request pushing `fundedPercent > 100` is rejected with `OVER_FINANCING_BLOCKED`.
4. **Buyer Attestation (Optional Guard)**: If `requireBuyerConfirmation` is enabled, financing is blocked with `BUYER_CONFIRMATION_REQUIRED` until `ConfirmBuyerAttestation` records a buyer attestation hash on-chain.
5. **Rejection & Resubmission / Settlement**: A bank can `RejectInvoice` (freeing the hash so the Supplier can resubmit to another bank) or `SettleInvoice` once `FINANCED` (`FINANCED` → `SETTLED`).

---

## 6. How Docker and `fabric-samples` Help Development

Running a real multi-organization blockchain manually would require installing, configuring, and networking Certificate Authorities, TLS certificates, peer nodes, an ordering service, and CouchDB databases by hand.

Here is what **`fabric-samples/test-network`** + **Docker** handle for us automatically:

1. **Containerized Multi-Org Infrastructure (`docker compose`)**:
   - Spins up isolated containers simulating separate organizations on one machine:
     - `orderer.example.com` (Raft ordering service on port `7050`)
     - `peer0.org1.example.com` (`7051`), `peer0.org2.example.com` (`9051`), `peer0.org3.example.com` (`11051`)
     - `couchdb0`, `couchdb1`, `couchdb4` (each peer's isolated world-state & private-state database)
     - `ca_org1`, `ca_org2`, `ca_org3`, `ca_orderer` (Certificate Authorities)
   - When chaincode is deployed, Fabric peers dynamically build and launch **chaincode execution containers** (`dev-peer0.org1...-factoring_2.0-...`) that run our compiled Node.js contract.
2. **Automated Identity & Channel Provisioning (`network.sh` & `addOrg3.sh`)**:
   - Generates real X.509 MSP certificates, private keys, and TLS CA certificates under `fabric-samples/test-network/organizations/`.
   - Creates `mychannel`, joins all 3 peers, and configures anchor peers for cross-org private data gossip.
   - Our API ([env.ts](file:///home/shivasubramaniyams/Projects/blockchain/credence-fabric/api/src/config/env.ts)) points directly at `fabric-samples/test-network/organizations/` (via `FABRIC_TEST_NETWORK_PATH`, defaulting to `../../fabric-samples/test-network`) so `@hyperledger/fabric-gateway` signs every transaction with each org's real cryptographic key.
3. **Mock Mode for Fast UI/API Iteration (`FABRIC_MODE=mock`)**:
   - When you just want to work on the API or React UI without starting Docker containers, [mockLedgerClient.ts](file:///home/shivasubramaniyams/Projects/blockchain/credence-fabric/api/src/fabric/mockLedgerClient.ts) mirrors the exact chaincode rules, PDC permissions, and SSE events in memory.

---

## 7. Quick Start: Running & Testing

### Prerequisites
- Node.js 20+ and npm
- Docker & Docker Compose (for live Fabric mode)
- `fabric-samples` cloned alongside `credence-fabric` (for live Fabric mode)

### 1. Run Chaincode Unit Tests (No Docker Needed)
```bash
cd chaincode
npm install
npm test
```

### 2. Option A — Run API + Frontend in Mock Mode (Fastest)
```bash
# Terminal 1: API
cd api
npm install
FABRIC_MODE=mock npm run dev

# Terminal 2: Frontend
cd frontend
npm install
npm run dev
```
Open the Vite URL shown in Terminal 2 (typically `http://localhost:5173`).

### 3. Option B — Deploy & Run Against Live 3-Org Hyperledger Fabric
From `../fabric-samples/test-network`:
```bash
# 1. Start network with CouchDB + Org3
./network.sh down
./network.sh up createChannel -c mychannel -ca -s couchdb
cd addOrg3 && ./addOrg3.sh up -c mychannel -ca -s couchdb && cd ..

# 2. Deploy chaincode (Org1 + Org2)
./network.sh deployCC \
  -ccn factoring \
  -ccp /home/shivasubramaniyams/Projects/blockchain/credence-fabric/chaincode \
  -ccl typescript \
  -c mychannel \
  -ccv 2.0 \
  -ccs 2 \
  -cccg /home/shivasubramaniyams/Projects/blockchain/credence-fabric/chaincode/collections_config.json
```
*(Remember to also install `factoring.tar.gz` and run `peer lifecycle chaincode approveformyorg` for `Org3MSP` on `localhost:11051` using the same package ID, version `2.0`, sequence `2`, and `collections_config.json` so `Org3MSP` can endorse and query.)*

Then start the API in live Fabric Gateway mode and the frontend:
```bash
# Terminal 1: Live API (defaults to FABRIC_MODE=gateway)
cd api
npm run dev

# Terminal 2: Frontend
cd frontend
npm run dev
```

### 4. Shut Down Fabric Containers When Done
```bash
cd ../fabric-samples/test-network
./network.sh down
```
