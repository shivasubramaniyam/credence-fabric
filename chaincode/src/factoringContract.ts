import {
  Context,
  Contract,
  Info,
  Returns,
  Transaction,
} from "fabric-contract-api";
import { KeyEndorsementPolicy } from "fabric-shim";
import * as crypto from "crypto";
import {
  BankMSP,
  PrivateBankQuote,
  PrivateInvoiceDetails,
  PublicInvoiceRecord,
  SubmissionMode,
} from "./invoice";

@Info({
  title: "FactoringContract",
  description: "Multi-Bank Invoice Factoring with PDC, Blind RFQ & Syndication",
})
export class FactoringContract extends Contract {
  private getCollectionForBank(bankMSP: string): string {
    if (bankMSP === "Org2MSP") return "collectionSupplierBankA";
    if (bankMSP === "Org3MSP") return "collectionSupplierBankB";
    throw new Error(`Unsupported bank MSP: ${bankMSP}`);
  }

  private quoteKey(invoiceHash: string): string {
    return `quote_${invoiceHash}`;
  }

  private computeHash(
    invoiceNumber: string,
    supplierName: string,
    buyerName: string,
    amount: number,
  ): string {
    const normalized = `${invoiceNumber.trim().toUpperCase()}|${supplierName.trim().toUpperCase()}|${buyerName.trim().toUpperCase()}|${Number(amount).toFixed(2)}`;
    return crypto.createHash("sha256").update(normalized).digest("hex");
  }

  private getTxIsoTimestamp(ctx: Context): string {
    const ts = ctx.stub.getTxTimestamp();
    const rawSeconds = ts.seconds as unknown as
      | number
      | { toNumber?: () => number; low?: number };
    const seconds =
      typeof rawSeconds === "number"
        ? rawSeconds
        : typeof rawSeconds?.toNumber === "function"
          ? rawSeconds.toNumber()
          : Number(rawSeconds?.low ?? 0);
    return new Date(seconds * 1000).toISOString();
  }

  private async applyStateEndorsement(
    ctx: Context,
    key: string,
    orgs: string[],
  ): Promise<void> {
    if (typeof ctx.stub.setStateValidationParameter !== "function") {
      return;
    }
    const ep = new KeyEndorsementPolicy();
    ep.addOrgs("MEMBER", ...orgs);
    await ctx.stub.setStateValidationParameter(key, ep.getPolicy());
  }

  private async loadBankInvoice(
    ctx: Context,
    invoiceHash: string,
  ): Promise<{
    callerMSP: BankMSP;
    collection: string;
    privateRecord: PrivateInvoiceDetails;
    publicRecord: PublicInvoiceRecord;
  }> {
    const callerMSP = ctx.clientIdentity.getMSPID();
    const collection = this.getCollectionForBank(callerMSP);

    const privateBytes = await ctx.stub.getPrivateData(collection, invoiceHash);
    if (!privateBytes || privateBytes.length === 0) {
      throw new Error(`Invoice ${invoiceHash} not found in ${collection}`);
    }

    const publicBytes = await ctx.stub.getState(invoiceHash);
    if (!publicBytes || publicBytes.length === 0) {
      throw new Error(`Public record for invoice ${invoiceHash} not found`);
    }

    return {
      callerMSP: callerMSP as BankMSP,
      collection,
      privateRecord: JSON.parse(
        Buffer.from(privateBytes).toString("utf8"),
      ) as PrivateInvoiceDetails,
      publicRecord: JSON.parse(
        Buffer.from(publicBytes).toString("utf8"),
      ) as PublicInvoiceRecord,
    };
  }

  // 1. Supplier submits an invoice directly to one bank OR opens blind RFQ to both banks
  @Transaction()
  public async SubmitInvoice(ctx: Context): Promise<string> {
    if (ctx.clientIdentity.getMSPID() !== "Org1MSP") {
      throw new Error("Only Supplier (Org1MSP) can submit invoices");
    }

    const transientMap = ctx.stub.getTransient();
    const rawBytes = transientMap.get("invoice_data");
    if (!rawBytes || rawBytes.length === 0) {
      throw new Error("Missing transient field: invoice_data");
    }

    const input = JSON.parse(Buffer.from(rawBytes).toString("utf8"));
    const amount = Number(input.amount);
    const discountRate = Number(input.discountRate ?? 0);
    const mode: SubmissionMode = input.mode === "RFQ" ? "RFQ" : "DIRECT";
    const requireBuyerConfirmation = Boolean(input.requireBuyerConfirmation);
    const buyerAttestationHash =
      typeof input.buyerAttestationHash === "string" &&
      input.buyerAttestationHash.trim().length > 0
        ? input.buyerAttestationHash.trim()
        : undefined;

    if (
      !input.invoiceNumber ||
      !input.supplierName ||
      !input.buyerName ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !Number.isFinite(discountRate) ||
      discountRate < 0 ||
      discountRate > 100
    ) {
      throw new Error(
        "Invalid invoice_data: invoiceNumber, supplierName, buyerName, amount (> 0), and discountRate (0-100) are required",
      );
    }

    if (mode === "DIRECT" && !input.targetBankMSP) {
      throw new Error("targetBankMSP is required for DIRECT invoice submission");
    }

    const invoiceHash = this.computeHash(
      input.invoiceNumber,
      input.supplierName,
      input.buyerName,
      amount,
    );

    // Double-financing guard: block unless a previous submission was REJECTED
    const existingPublicBytes = await ctx.stub.getState(invoiceHash);
    if (existingPublicBytes && existingPublicBytes.length > 0) {
      const existingPublic = JSON.parse(
        Buffer.from(existingPublicBytes).toString("utf8"),
      ) as PublicInvoiceRecord;

      if (existingPublic.status !== "REJECTED") {
        throw new Error(
          `DOUBLE_FINANCING_BLOCKED: Invoice hash ${invoiceHash} already exists on-chain with status ${existingPublic.status}`,
        );
      }
    }

    const txTimestamp = this.getTxIsoTimestamp(ctx);
    const initialStatus = mode === "RFQ" ? "OPEN" : "SUBMITTED";

    const publicRecord: PublicInvoiceRecord = {
      docType: "publicInvoice",
      invoiceHash,
      mode,
      status: initialStatus,
      submittedAt: txTimestamp,
      fundedPercent: 0,
      allocations: [],
      requireBuyerConfirmation,
      buyerConfirmed: Boolean(buyerAttestationHash),
      ...(buyerAttestationHash
        ? { buyerAttestationHash, buyerConfirmedAt: txTimestamp }
        : {}),
    };

    const privateRecord: PrivateInvoiceDetails = {
      docType: "privateInvoice",
      invoiceHash,
      invoiceNumber: String(input.invoiceNumber).trim(),
      supplierName: String(input.supplierName).trim(),
      buyerName: String(input.buyerName).trim(),
      amount,
      discountRate,
      targetBankMSP: mode === "RFQ" ? "OPEN" : input.targetBankMSP,
      mode,
      status: initialStatus,
      fundedPercent: 0,
    };

    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );

    if (mode === "RFQ") {
      await ctx.stub.putPrivateData(
        "collectionSupplierBankA",
        invoiceHash,
        Buffer.from(JSON.stringify(privateRecord)),
      );
      await ctx.stub.putPrivateData(
        "collectionSupplierBankB",
        invoiceHash,
        Buffer.from(JSON.stringify(privateRecord)),
      );
      ctx.stub.setEvent(
        "InvoiceRFQOpened",
        Buffer.from(JSON.stringify({ invoiceHash, mode: "RFQ" })),
      );
    } else {
      const collection = this.getCollectionForBank(input.targetBankMSP);
      await ctx.stub.putPrivateData(
        collection,
        invoiceHash,
        Buffer.from(JSON.stringify(privateRecord)),
      );
      // Enforce State-Based Endorsement for this specific invoice key
      await this.applyStateEndorsement(ctx, invoiceHash, [
        "Org1MSP",
        input.targetBankMSP,
      ]);
      ctx.stub.setEvent(
        "InvoiceSubmitted",
        Buffer.from(
          JSON.stringify({ invoiceHash, targetBankMSP: input.targetBankMSP }),
        ),
      );
    }

    return invoiceHash;
  }

  // 2. Record buyer confirmation / anti-fraud attestation on-chain
  @Transaction()
  public async ConfirmBuyerAttestation(
    ctx: Context,
    invoiceHash: string,
    attestationHash: string,
  ): Promise<void> {
    const cleanAttestation = (attestationHash ?? "").trim();
    if (!cleanAttestation) {
      throw new Error("Attestation hash is required");
    }

    const publicBytes = await ctx.stub.getState(invoiceHash);
    if (!publicBytes || publicBytes.length === 0) {
      throw new Error(`Public record for invoice ${invoiceHash} not found`);
    }

    const publicRecord = JSON.parse(
      Buffer.from(publicBytes).toString("utf8"),
    ) as PublicInvoiceRecord;

    const txTimestamp = this.getTxIsoTimestamp(ctx);
    publicRecord.buyerConfirmed = true;
    publicRecord.buyerAttestationHash = cleanAttestation;
    publicRecord.buyerConfirmedAt = txTimestamp;

    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );

    ctx.stub.setEvent(
      "BuyerConfirmed",
      Buffer.from(
        JSON.stringify({
          invoiceHash,
          buyerAttestationHash: cleanAttestation,
        }),
      ),
    );
  }

  // 3. Bank A or Bank B submits a private blind RFQ quote into its own PDC
  @Transaction()
  public async SubmitBankQuote(
    ctx: Context,
    invoiceHash: string,
    discountRateStr: string,
    advanceRateStr: string,
    sharePercentStr: string = "100",
    notes: string = "",
  ): Promise<void> {
    const callerMSP = ctx.clientIdentity.getMSPID();
    const collection = this.getCollectionForBank(callerMSP);

    const discountRate = Number(discountRateStr);
    const advanceRate = Number(advanceRateStr);
    const offeredSharePercent = Number(sharePercentStr);

    if (
      !Number.isFinite(discountRate) ||
      discountRate < 0 ||
      discountRate > 100 ||
      !Number.isFinite(advanceRate) ||
      advanceRate <= 0 ||
      advanceRate > 100 ||
      !Number.isFinite(offeredSharePercent) ||
      offeredSharePercent <= 0 ||
      offeredSharePercent > 100
    ) {
      throw new Error(
        "Invalid quote terms: discountRate (0-100), advanceRate (1-100), and sharePercent (1-100) required",
      );
    }

    const privateBytes = await ctx.stub.getPrivateData(collection, invoiceHash);
    if (!privateBytes || privateBytes.length === 0) {
      throw new Error(`Invoice ${invoiceHash} not found in ${collection}`);
    }

    const publicBytes = await ctx.stub.getState(invoiceHash);
    if (!publicBytes || publicBytes.length === 0) {
      throw new Error(`Public record for invoice ${invoiceHash} not found`);
    }
    const publicRecord = JSON.parse(
      Buffer.from(publicBytes).toString("utf8"),
    ) as PublicInvoiceRecord;

    if (publicRecord.status !== "OPEN" && publicRecord.status !== "PARTIAL") {
      throw new Error(
        `Quotes can only be submitted for OPEN or PARTIAL invoices (current: ${publicRecord.status})`,
      );
    }

    const quote: PrivateBankQuote = {
      docType: "bankQuote",
      invoiceHash,
      bankMSP: callerMSP as BankMSP,
      discountRate,
      advanceRate,
      offeredSharePercent,
      ...(notes.trim() ? { notes: notes.trim() } : {}),
      quotedAt: this.getTxIsoTimestamp(ctx),
      status: "PENDING",
    };

    await ctx.stub.putPrivateData(
      collection,
      this.quoteKey(invoiceHash),
      Buffer.from(JSON.stringify(quote)),
    );

    // Emit only non-sensitive metadata publicly
    ctx.stub.setEvent(
      "BankQuoteSubmitted",
      Buffer.from(JSON.stringify({ invoiceHash, bankMSP: callerMSP })),
    );
  }

  // 4. Read a private bank quote (memberOnlyRead isolates Bank A vs Bank B)
  @Transaction(false)
  @Returns("string")
  public async GetBankQuote(
    ctx: Context,
    collection: string,
    invoiceHash: string,
  ): Promise<string> {
    const data = await ctx.stub.getPrivateData(
      collection,
      this.quoteKey(invoiceHash),
    );
    if (!data || data.length === 0) {
      throw new Error(
        `No quote found for ${invoiceHash} in ${collection}`,
      );
    }
    return Buffer.from(data).toString("utf8");
  }

  // 5. Supplier accepts a winning bank quote and locks the invoice to that bank
  @Transaction()
  public async AcceptBankQuote(
    ctx: Context,
    invoiceHash: string,
    bankMSP: string,
  ): Promise<void> {
    if (ctx.clientIdentity.getMSPID() !== "Org1MSP") {
      throw new Error("Only Supplier (Org1MSP) can accept bank quotes");
    }

    const collection = this.getCollectionForBank(bankMSP);
    const quoteBytes = await ctx.stub.getPrivateData(
      collection,
      this.quoteKey(invoiceHash),
    );
    if (!quoteBytes || quoteBytes.length === 0) {
      throw new Error(`No quote found from ${bankMSP} for ${invoiceHash}`);
    }

    const quote = JSON.parse(
      Buffer.from(quoteBytes).toString("utf8"),
    ) as PrivateBankQuote;

    const privateBytes = await ctx.stub.getPrivateData(collection, invoiceHash);
    if (!privateBytes || privateBytes.length === 0) {
      throw new Error(`Invoice ${invoiceHash} not found in ${collection}`);
    }
    const privateRecord = JSON.parse(
      Buffer.from(privateBytes).toString("utf8"),
    ) as PrivateInvoiceDetails;

    const publicBytes = await ctx.stub.getState(invoiceHash);
    if (!publicBytes || publicBytes.length === 0) {
      throw new Error(`Public record for invoice ${invoiceHash} not found`);
    }
    const publicRecord = JSON.parse(
      Buffer.from(publicBytes).toString("utf8"),
    ) as PublicInvoiceRecord;

    if (publicRecord.status !== "OPEN") {
      throw new Error(
        `Cannot accept quote when invoice status is ${publicRecord.status}`,
      );
    }

    quote.status = "ACCEPTED";
    privateRecord.discountRate = quote.discountRate;
    privateRecord.targetBankMSP = bankMSP as BankMSP;
    privateRecord.status = "SUBMITTED";

    publicRecord.status = "SUBMITTED";
    publicRecord.winningBankMSP = bankMSP as BankMSP;

    await ctx.stub.putPrivateData(
      collection,
      this.quoteKey(invoiceHash),
      Buffer.from(JSON.stringify(quote)),
    );
    await ctx.stub.putPrivateData(
      collection,
      invoiceHash,
      Buffer.from(JSON.stringify(privateRecord)),
    );
    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );

    await this.applyStateEndorsement(ctx, invoiceHash, ["Org1MSP", bankMSP]);

    ctx.stub.setEvent(
      "BankQuoteAccepted",
      Buffer.from(JSON.stringify({ invoiceHash, winningBankMSP: bankMSP })),
    );
  }

  // 6. Bank A or Bank B finances all (100%) or a syndicated share (<100%) of an invoice
  @Transaction()
  public async FinanceInvoice(
    ctx: Context,
    invoiceHash: string,
    sharePercentStr: string = "100",
  ): Promise<void> {
    const sharePercent = Number(sharePercentStr);
    if (
      !Number.isFinite(sharePercent) ||
      sharePercent <= 0 ||
      sharePercent > 100
    ) {
      throw new Error("sharePercent must be between 1 and 100");
    }

    const { callerMSP, collection, privateRecord, publicRecord } =
      await this.loadBankInvoice(ctx, invoiceHash);

    if (publicRecord.requireBuyerConfirmation && !publicRecord.buyerConfirmed) {
      throw new Error(
        `BUYER_CONFIRMATION_REQUIRED: Invoice ${invoiceHash} requires buyer attestation before financing`,
      );
    }

    if (
      publicRecord.status !== "SUBMITTED" &&
      publicRecord.status !== "OPEN" &&
      publicRecord.status !== "PARTIAL"
    ) {
      throw new Error(
        `Invoice ${invoiceHash} cannot be financed from status ${publicRecord.status}`,
      );
    }

    if (
      publicRecord.winningBankMSP &&
      publicRecord.winningBankMSP !== callerMSP
    ) {
      throw new Error(
        `Invoice ${invoiceHash} is locked to winning bank ${publicRecord.winningBankMSP}`,
      );
    }

    const currentFunded = publicRecord.fundedPercent ?? 0;
    const nextFunded = currentFunded + sharePercent;
    if (nextFunded > 100) {
      throw new Error(
        `OVER_FINANCING_BLOCKED: Requested ${sharePercent}% exceeds remaining ${100 - currentFunded}%`,
      );
    }

    const txTimestamp = this.getTxIsoTimestamp(ctx);
    const nextStatus = nextFunded === 100 ? "FINANCED" : "PARTIAL";

    publicRecord.fundedPercent = nextFunded;
    publicRecord.allocations = [
      ...(publicRecord.allocations ?? []),
      { bankMSP: callerMSP, sharePercent, financedAt: txTimestamp },
    ];
    publicRecord.status = nextStatus;
    if (nextStatus === "FINANCED") {
      publicRecord.financedAt = txTimestamp;
    }

    privateRecord.fundedPercent = nextFunded;
    privateRecord.status = nextStatus;

    await ctx.stub.putPrivateData(
      collection,
      invoiceHash,
      Buffer.from(JSON.stringify(privateRecord)),
    );
    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );

    ctx.stub.setEvent(
      "InvoiceFinanced",
      Buffer.from(
        JSON.stringify({
          invoiceHash,
          bank: callerMSP,
          sharePercent,
          fundedPercent: nextFunded,
          status: nextStatus,
        }),
      ),
    );
  }

  // 7. Bank A or Bank B rejects a submitted invoice, freeing it for re-submission
  @Transaction()
  public async RejectInvoice(
    ctx: Context,
    invoiceHash: string,
    reason: string,
  ): Promise<void> {
    const cleanReason = (reason ?? "").trim();
    if (!cleanReason) {
      throw new Error("Rejection reason is required");
    }

    const { callerMSP, collection, privateRecord, publicRecord } =
      await this.loadBankInvoice(ctx, invoiceHash);

    if (
      privateRecord.status !== "SUBMITTED" &&
      privateRecord.status !== "OPEN"
    ) {
      throw new Error(
        `Invoice ${invoiceHash} cannot be rejected from status ${privateRecord.status}`,
      );
    }

    const txTimestamp = this.getTxIsoTimestamp(ctx);
    privateRecord.status = "REJECTED";
    privateRecord.rejectionReason = cleanReason;
    publicRecord.status = "REJECTED";
    publicRecord.rejectedAt = txTimestamp;
    publicRecord.rejectionReason = cleanReason;

    await ctx.stub.putPrivateData(
      collection,
      invoiceHash,
      Buffer.from(JSON.stringify(privateRecord)),
    );
    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );

    ctx.stub.setEvent(
      "InvoiceRejected",
      Buffer.from(
        JSON.stringify({ invoiceHash, bank: callerMSP, reason: cleanReason }),
      ),
    );
  }

  // 8. Financing bank marks a financed invoice as settled after buyer repayment
  @Transaction()
  public async SettleInvoice(
    ctx: Context,
    invoiceHash: string,
  ): Promise<void> {
    const { callerMSP, collection, privateRecord, publicRecord } =
      await this.loadBankInvoice(ctx, invoiceHash);

    if (publicRecord.status !== "FINANCED") {
      throw new Error(
        `Invoice ${invoiceHash} must be FINANCED before settlement (current: ${publicRecord.status})`,
      );
    }

    const txTimestamp = this.getTxIsoTimestamp(ctx);
    privateRecord.status = "SETTLED";
    privateRecord.settledAt = txTimestamp;
    publicRecord.status = "SETTLED";
    publicRecord.settledAt = txTimestamp;

    await ctx.stub.putPrivateData(
      collection,
      invoiceHash,
      Buffer.from(JSON.stringify(privateRecord)),
    );
    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );

    ctx.stub.setEvent(
      "InvoiceSettled",
      Buffer.from(JSON.stringify({ invoiceHash, bank: callerMSP })),
    );
  }

  // 9. Read private invoice details (Fabric automatically blocks unauthorized orgs via memberOnlyRead)
  @Transaction(false)
  @Returns("string")
  public async GetPrivateInvoice(
    ctx: Context,
    collection: string,
    invoiceHash: string,
  ): Promise<string> {
    const data = await ctx.stub.getPrivateData(collection, invoiceHash);
    if (!data || data.length === 0) {
      throw new Error(
        `No private data found for ${invoiceHash} in ${collection}`,
      );
    }
    return Buffer.from(data).toString("utf8");
  }

  // 10. Verify private data hash without requiring memberOnlyRead access
  @Transaction(false)
  @Returns("string")
  public async VerifyPrivateDataHash(
    ctx: Context,
    collection: string,
    invoiceHash: string,
  ): Promise<string> {
    const hashBytes = await ctx.stub.getPrivateDataHash(collection, invoiceHash);
    if (!hashBytes || hashBytes.length === 0) {
      throw new Error(
        `No private data hash found for ${invoiceHash} in ${collection}`,
      );
    }
    return Buffer.from(hashBytes).toString("hex");
  }

  // 11. CouchDB rich query: return all public invoice hashes and statuses
  @Transaction(false)
  @Returns("string")
  public async GetAllPublicHashes(ctx: Context): Promise<string> {
    const query = JSON.stringify({ selector: { docType: "publicInvoice" } });
    const iterator = await ctx.stub.getQueryResult(query);
    const results: PublicInvoiceRecord[] = [];

    let res = await iterator.next();
    while (!res.done) {
      if (res.value?.value) {
        results.push(JSON.parse(Buffer.from(res.value.value).toString("utf8")));
      }
      res = await iterator.next();
    }
    await iterator.close();
    return JSON.stringify(results);
  }

  // 12. Paginated CouchDB rich query for large public ledgers
  @Transaction(false)
  @Returns("string")
  public async GetPublicHashesPaginated(
    ctx: Context,
    pageSizeStr: string,
    bookmark: string = "",
  ): Promise<string> {
    const pageSize = Number(pageSizeStr);
    if (!Number.isInteger(pageSize) || pageSize <= 0 || pageSize > 200) {
      throw new Error("pageSize must be an integer between 1 and 200");
    }

    const query = JSON.stringify({ selector: { docType: "publicInvoice" } });
    const response = await ctx.stub.getQueryResultWithPagination(
      query,
      pageSize,
      bookmark,
    );
    const records: PublicInvoiceRecord[] = [];

    let res = await response.iterator.next();
    while (!res.done) {
      if (res.value?.value) {
        records.push(JSON.parse(Buffer.from(res.value.value).toString("utf8")));
      }
      res = await response.iterator.next();
    }
    await response.iterator.close();

    return JSON.stringify({
      records,
      bookmark: response.metadata.bookmark,
      fetchedRecordsCount: response.metadata.fetchedRecordsCount,
    });
  }
}
