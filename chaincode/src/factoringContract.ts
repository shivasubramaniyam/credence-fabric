import {
  Context,
  Contract,
  Info,
  Returns,
  Transaction,
} from "fabric-contract-api";
import * as crypto from "crypto";
import { PrivateInvoiceDetails, PublicInvoiceRecord } from "./invoice";

@Info({
  title: "FactoringContract",
  description: "Multi-Bank Invoice Factoring with PDC",
})
export class FactoringContract extends Contract {
  private getCollectionForBank(bankMSP: string): string {
    if (bankMSP === "Org2MSP") return "collectionSupplierBankA";
    if (bankMSP === "Org3MSP") return "collectionSupplierBankB";
    throw new Error(`Unsupported bank MSP: ${bankMSP}`);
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

  private async loadBankInvoice(
    ctx: Context,
    invoiceHash: string,
  ): Promise<{
    callerMSP: string;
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
      callerMSP,
      collection,
      privateRecord: JSON.parse(
        Buffer.from(privateBytes).toString("utf8"),
      ) as PrivateInvoiceDetails,
      publicRecord: JSON.parse(
        Buffer.from(publicBytes).toString("utf8"),
      ) as PublicInvoiceRecord,
    };
  }

  // 1. Supplier submits an invoice privately to Bank A or Bank B
  @Transaction()
  public async SubmitInvoice(ctx: Context): Promise<string> {
    if (ctx.clientIdentity.getMSPID() !== "Org1MSP") {
      throw new Error("Only Supplier (Org1MSP) can submit invoices");
    }

    // Read sensitive payload from transient map so it never enters public block args
    const transientMap = ctx.stub.getTransient();
    const rawBytes = transientMap.get("invoice_data");
    if (!rawBytes || rawBytes.length === 0) {
      throw new Error("Missing transient field: invoice_data");
    }

    const input = JSON.parse(Buffer.from(rawBytes).toString("utf8"));
    const amount = Number(input.amount);
    const discountRate = Number(input.discountRate);

    if (
      !input.invoiceNumber ||
      !input.supplierName ||
      !input.buyerName ||
      !input.targetBankMSP ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !Number.isFinite(discountRate) ||
      discountRate < 0 ||
      discountRate > 100
    ) {
      throw new Error(
        "Invalid invoice_data: invoiceNumber, supplierName, buyerName, amount (> 0), discountRate (0-100), and targetBankMSP are required",
      );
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

    const collection = this.getCollectionForBank(input.targetBankMSP);
    const txTimestamp = this.getTxIsoTimestamp(ctx);

    const publicRecord: PublicInvoiceRecord = {
      docType: "publicInvoice",
      invoiceHash,
      status: "SUBMITTED",
      submittedAt: txTimestamp,
    };

    const privateRecord: PrivateInvoiceDetails = {
      docType: "privateInvoice",
      invoiceHash,
      invoiceNumber: String(input.invoiceNumber).trim(),
      supplierName: String(input.supplierName).trim(),
      buyerName: String(input.buyerName).trim(),
      amount,
      discountRate,
      targetBankMSP: input.targetBankMSP,
      status: "SUBMITTED",
    };

    await ctx.stub.putState(
      invoiceHash,
      Buffer.from(JSON.stringify(publicRecord)),
    );
    await ctx.stub.putPrivateData(
      collection,
      invoiceHash,
      Buffer.from(JSON.stringify(privateRecord)),
    );

    ctx.stub.setEvent(
      "InvoiceSubmitted",
      Buffer.from(JSON.stringify({ invoiceHash })),
    );
    return invoiceHash;
  }

  // 2. Bank A or Bank B approves and finances an invoice in its own collection
  @Transaction()
  public async FinanceInvoice(
    ctx: Context,
    invoiceHash: string,
  ): Promise<void> {
    const { callerMSP, collection, privateRecord, publicRecord } =
      await this.loadBankInvoice(ctx, invoiceHash);

    if (privateRecord.status !== "SUBMITTED") {
      throw new Error(
        `Invoice ${invoiceHash} cannot be financed from status ${privateRecord.status}`,
      );
    }

    const txTimestamp = this.getTxIsoTimestamp(ctx);
    privateRecord.status = "FINANCED";
    publicRecord.status = "FINANCED";
    publicRecord.financedAt = txTimestamp;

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
      Buffer.from(JSON.stringify({ invoiceHash, bank: callerMSP })),
    );
  }

  // 3. Bank A or Bank B rejects a submitted invoice, freeing it for re-submission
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

    if (privateRecord.status !== "SUBMITTED") {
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

  // 4. Financing bank marks a financed invoice as settled after buyer repayment
  @Transaction()
  public async SettleInvoice(
    ctx: Context,
    invoiceHash: string,
  ): Promise<void> {
    const { callerMSP, collection, privateRecord, publicRecord } =
      await this.loadBankInvoice(ctx, invoiceHash);

    if (privateRecord.status !== "FINANCED") {
      throw new Error(
        `Invoice ${invoiceHash} must be FINANCED before settlement (current: ${privateRecord.status})`,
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

  // 5. Read private invoice details (Fabric automatically blocks unauthorized orgs via memberOnlyRead)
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

  // 6. Verify private data hash without requiring memberOnlyRead access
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

  // 7. CouchDB rich query: return all public invoice hashes and statuses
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

  // 8. Paginated CouchDB rich query for large public ledgers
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
