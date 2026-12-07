import { BybitApi } from "./provider-bybit-base.js";

export class Api extends BybitApi {
  public readonly apiName = "Bybit";

  public getCategory(): string {
    return "spot";
  }
}
