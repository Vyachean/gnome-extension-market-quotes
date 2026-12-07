import { BybitApi } from "./provider-bybit-base.js";

export class Api extends BybitApi {
  public readonly apiName = "Bybit Perpetual";

  public getCategory(): string {
    return "linear";
  }
}
