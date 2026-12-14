import { HttpError } from "../lib/http-error.js";

export function createAboutController({ aboutService }) {
  return {
    get: async () => ({ statusCode: 200, body: { about: aboutService.getVersion() } }),
    check: async () => {
      try {
        return { statusCode: 200, body: { update: await aboutService.checkForUpdate() } };
      } catch {
        throw new HttpError(502, "暂时无法检查更新");
      }
    },
    status: async () => ({ statusCode: 200, body: { updater: aboutService.getUpdateStatus() } }),
    upgrade: async () => ({ statusCode: 202, body: { job: await aboutService.startUpdate() } }),
  };
}
