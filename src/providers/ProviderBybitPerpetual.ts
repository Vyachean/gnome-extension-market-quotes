import { BybitApi } from "./ProviderBybitBase.js";

export class Api extends BybitApi {
  apiName = "Bybit Perpetual";

  getCategory(): string {
    return "linear";
  }
}
