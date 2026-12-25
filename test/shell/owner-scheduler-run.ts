// Separate GJS run: replays the exact GTK-persisted owner rows through the production PollLoop.
import { checkOwnerSlowUrls } from "./owner-scheduler-smoke.js";
import { readOwnerRows } from "./owner-rows.js";

const sequence = await checkOwnerSlowUrls(readOwnerRows());
print(`MARKET_QUOTES_OWNER_SCHEDULER_SEQUENCE ${sequence}`);
print("MARKET_QUOTES_OWNER_SCHEDULER_OK");
