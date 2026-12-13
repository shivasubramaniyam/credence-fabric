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
    buyerName: string,
    amount: number,
  ): string {
    const normalized = `${invoiceNumber.trim().toUpperCase()}|${buyerName.trim().toUpperCase()}|${amount}`;
    return crypto.createHash("sha256").update(normalized).digest("hex");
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
    if (
      !input.invoiceNumber ||
      !input.supplierName ||
      !input.buyerName ||
      !input.targetBankMSP ||
      Number.isNaN(Number(input.amount)) ||
      Number(input.amount) <= 0 ||
      Number.isNaN(Number(input.discountRate))
    ) {
      throw new Error(
        "Invalid invoice_data: invoiceNumber, supplierName, buyerName, amount (> 0), discountRate, and targetBankMSP are required",
      );
    }

    const invoiceHash = this.computeHash(
      input.invoiceNumber,
      input.buyerName,
      Number(input.amount),
    );

    // Double-financing guard: check public channel state for existing hash
    const existingPublic = await ctx.stub.getState(invoiceHash);
    if (existingPublic && existingPublic.length > 0) {
      throw new Error(
        `DOUBLE_FINANCING_BLOCKED: Invoice hash ${invoiceHash} already exists on-chain`,
      );
    }

    const collection = this.getCollectionForBank(input.targetBankMSP);
    const txTimestamp = new Date(
      ctx.stub.getTxTimestamp().seconds.low * 1000,
    ).toISOString();

    const publicRecord: PublicInvoiceRecord = {
      docType: "publicInvoice",
      invoiceHash,
      status: "SUBMITTED",
      submittedAt: txTimestamp,
    };

    const privateRecord: PrivateInvoiceDetails = {
      docType: "privateInvoice",
      invoiceHash,
      invoiceNumber: input.invoiceNumber,
      supplierName: input.supplierName,
      buyerName: input.buyerName,
      amount: Number(input.amount),
      discountRate: Number(input.discountRate),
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
    const callerMSP = ctx.clientIdentity.getMSPID();
    const collection = this.getCollectionForBank(callerMSP);

    const privateBytes = await ctx.stub.getPrivateData(collection, invoiceHash);
    if (!privateBytes || privateBytes.length === 0) {
      throw new Error(`Invoice ${invoiceHash} not found in ${collection}`);
    }

    const privateRecord: PrivateInvoiceDetails = JSON.parse(
      Buffer.from(privateBytes).toString("utf8"),
    );
    if (privateRecord.status === "FINANCED") {
      throw new Error(`Invoice ${invoiceHash} is already financed`);
    }

    const publicBytes = await ctx.stub.getState(invoiceHash);
    if (!publicBytes || publicBytes.length === 0) {
      throw new Error(`Public record for invoice ${invoiceHash} not found`);
    }
    const publicRecord: PublicInvoiceRecord = JSON.parse(
      Buffer.from(publicBytes).toString("utf8"),
    );
    const txTimestamp = new Date(
      ctx.stub.getTxTimestamp().seconds.low * 1000,
    ).toISOString();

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

  // 3. Read private invoice details (Fabric automatically blocks unauthorized orgs via memberOnlyRead)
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

  // 4. CouchDB rich query: return all public invoice hashes and statuses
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
}
