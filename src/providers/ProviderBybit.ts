import { BybitApi } from "./ProviderBybitBase.js";

export class Api extends BybitApi {
  apiName = "Bybit";

  getCategory(): string {
    return "spot";
  }
}
