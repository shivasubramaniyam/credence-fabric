const { describe, it, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const { FactoringContract } = require("../dist/factoringContract");

function createMockContext({ mspId = "Org1MSP", transient = {}, state, privateData } = {}) {
  const publicMap = state ?? new Map();
  const pdcMap =
    privateData ??
    new Map([
      ["collectionSupplierBankA", new Map()],
      ["collectionSupplierBankB", new Map()],
    ]);
  const events = [];

  const transientMap = new Map(
    Object.entries(transient).map(([k, v]) => [k, Buffer.from(JSON.stringify(v), "utf8")]),
  );

  const ctx = {
    clientIdentity: {
      getMSPID: () => mspId,
    },
    stub: {
      getTransient: () => transientMap,
      getTxTimestamp: () => ({ seconds: 1700000000, nanos: 0 }),
      getState: async (key) => publicMap.get(key) ?? Buffer.alloc(0),
      putState: async (key, value) => {
        publicMap.set(key, Buffer.from(value));
      },
      getPrivateData: async (collection, key) => {
        const col = pdcMap.get(collection);
        return col?.get(key) ?? Buffer.alloc(0);
      },
      putPrivateData: async (collection, key, value) => {
        if (!pdcMap.has(collection)) pdcMap.set(collection, new Map());
        pdcMap.get(collection).set(key, Buffer.from(value));
      },
      getPrivateDataHash: async (collection, key) => {
        const val = pdcMap.get(collection)?.get(key);
        if (!val) return Buffer.alloc(0);
        return crypto.createHash("sha256").update(val).digest();
      },
      getQueryResult: async () => {
        const entries = Array.from(publicMap.entries()).map(([key, value]) => ({
          key,
          value,
        }));
        let idx = 0;
        return {
          next: async () =>
            idx < entries.length
              ? { done: false, value: entries[idx++] }
              : { done: true, value: undefined },
          close: async () => {},
        };
      },
      getQueryResultWithPagination: async (_query, pageSize, bookmark = "") => {
        const entries = Array.from(publicMap.entries()).map(([key, value]) => ({
          key,
          value,
        }));
        const start = bookmark ? Number(bookmark) : 0;
        const slice = entries.slice(start, start + pageSize);
        const nextBookmark = start + pageSize < entries.length ? String(start + pageSize) : "";
        let idx = 0;
        return {
          iterator: {
            next: async () =>
              idx < slice.length
                ? { done: false, value: slice[idx++] }
                : { done: true, value: undefined },
            close: async () => {},
          },
          metadata: {
            bookmark: nextBookmark,
            fetchedRecordsCount: slice.length,
          },
        };
      },
      setEvent: (name, payload) => {
        events.push({ name, payload: JSON.parse(Buffer.from(payload).toString("utf8")) });
      },
    },
  };

  return { ctx, publicMap, pdcMap, events };
}

describe("FactoringContract", () => {
  let contract;
  let publicMap;
  let pdcMap;

  const baseInvoice = {
    invoiceNumber: "INV-2026-001",
    supplierName: "Acme Industrial",
    buyerName: "Globex Corp",
    amount: 50000,
    discountRate: 2.5,
    targetBankMSP: "Org2MSP",
  };

  beforeEach(() => {
    contract = new FactoringContract();
    publicMap = new Map();
    pdcMap = new Map([
      ["collectionSupplierBankA", new Map()],
      ["collectionSupplierBankB", new Map()],
    ]);
  });

  it("submits an invoice as Org1MSP and emits InvoiceSubmitted", async () => {
    const { ctx, events } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: baseInvoice },
      state: publicMap,
      privateData: pdcMap,
    });

    const hash = await contract.SubmitInvoice(ctx);
    assert.match(hash, /^[a-f0-9]{64}$/);
    assert.equal(publicMap.has(hash), true);
    assert.equal(pdcMap.get("collectionSupplierBankA").has(hash), true);
    assert.equal(events[0].name, "InvoiceSubmitted");
  });

  it("rejects SubmitInvoice from non-Org1MSP callers", async () => {
    const { ctx } = createMockContext({
      mspId: "Org2MSP",
      transient: { invoice_data: baseInvoice },
    });

    await assert.rejects(() => contract.SubmitInvoice(ctx), /Only Supplier \(Org1MSP\)/);
  });

  it("blocks double financing for the same invoice", async () => {
    const { ctx } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: baseInvoice },
      state: publicMap,
      privateData: pdcMap,
    });
    await contract.SubmitInvoice(ctx);

    const { ctx: dupCtx } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: { ...baseInvoice, targetBankMSP: "Org3MSP" } },
      state: publicMap,
      privateData: pdcMap,
    });

    await assert.rejects(() => contract.SubmitInvoice(dupCtx), /DOUBLE_FINANCING_BLOCKED/);
  });

  it("does not collide across different suppliers with same invoiceNumber and buyer", async () => {
    const { ctx: ctx1 } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: baseInvoice },
      state: publicMap,
      privateData: pdcMap,
    });
    const hash1 = await contract.SubmitInvoice(ctx1);

    const { ctx: ctx2 } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: { ...baseInvoice, supplierName: "Other Supplier LLC" } },
      state: publicMap,
      privateData: pdcMap,
    });
    const hash2 = await contract.SubmitInvoice(ctx2);

    assert.notEqual(hash1, hash2);
  });

  it("allows target bank to finance and settle, and blocks wrong bank", async () => {
    const { ctx: submitCtx } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: baseInvoice },
      state: publicMap,
      privateData: pdcMap,
    });
    const hash = await contract.SubmitInvoice(submitCtx);

    const { ctx: wrongBankCtx } = createMockContext({
      mspId: "Org3MSP",
      state: publicMap,
      privateData: pdcMap,
    });
    await assert.rejects(() => contract.FinanceInvoice(wrongBankCtx, hash), /not found/);

    const { ctx: bankACtx, events } = createMockContext({
      mspId: "Org2MSP",
      state: publicMap,
      privateData: pdcMap,
    });
    await contract.FinanceInvoice(bankACtx, hash);
    assert.equal(events[0].name, "InvoiceFinanced");

    await contract.SettleInvoice(bankACtx, hash);
    const pub = JSON.parse(publicMap.get(hash).toString("utf8"));
    assert.equal(pub.status, "SETTLED");
    assert.ok(pub.settledAt);
  });

  it("allows rejected invoice to be resubmitted to another bank", async () => {
    const { ctx: submitCtx } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: baseInvoice },
      state: publicMap,
      privateData: pdcMap,
    });
    const hash = await contract.SubmitInvoice(submitCtx);

    const { ctx: bankACtx } = createMockContext({
      mspId: "Org2MSP",
      state: publicMap,
      privateData: pdcMap,
    });
    await contract.RejectInvoice(bankACtx, hash, "Rate too low");

    const { ctx: resubmitCtx } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: { ...baseInvoice, targetBankMSP: "Org3MSP" } },
      state: publicMap,
      privateData: pdcMap,
    });
    const newHash = await contract.SubmitInvoice(resubmitCtx);
    assert.equal(newHash, hash);
    assert.equal(pdcMap.get("collectionSupplierBankB").has(hash), true);
  });

  it("verifies private data hash and paginates public hashes", async () => {
    const { ctx: submitCtx } = createMockContext({
      mspId: "Org1MSP",
      transient: { invoice_data: baseInvoice },
      state: publicMap,
      privateData: pdcMap,
    });
    const hash = await contract.SubmitInvoice(submitCtx);

    const { ctx: queryCtx } = createMockContext({
      mspId: "Org3MSP",
      state: publicMap,
      privateData: pdcMap,
    });
    const pdcHash = await contract.VerifyPrivateDataHash(
      queryCtx,
      "collectionSupplierBankA",
      hash,
    );
    assert.match(pdcHash, /^[a-f0-9]{64}$/);

    const pageJson = await contract.GetPublicHashesPaginated(queryCtx, "10", "");
    const page = JSON.parse(pageJson);
    assert.equal(page.records.length, 1);
    assert.equal(page.fetchedRecordsCount, 1);
  });
});
