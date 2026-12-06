/** 生成知识包与闲鱼上架公开入口。其它模块不引用这里的内部文件。 */
export { generateKnowledgePack } from "./logic/generation";
export {
  countGeneratedPacks,
  getGeneratedPack,
  listGeneratedPacks,
  type GeneratedPackView,
} from "./logic/pack-service";
export {
  findPromotedObjectId,
  promotePackToAsset,
  type PromotePackResult,
} from "./logic/promotion";
export {
  deliveryUrlFor,
  getListing,
  listCommerceListings,
  listListingsForPack,
  parseListingPriceFen,
  resolveDeliveryPack,
  startXianyuListing,
  type DeliveryPack,
} from "./logic/listing-service";
export { readXianyuConfig, sanitizeXianyuTitle, xianyuSign } from "./logic/xianyu-butler";
export {
  addRevenueEntry,
  listRevenueEntries,
  parseRevenueBody,
  revenueSummary,
  salesForPack,
} from "./logic/revenue-service";
export {
  salesFeedbackForPacks,
  type PackSalesFeedback,
} from "./logic/sales-feedback-service";
