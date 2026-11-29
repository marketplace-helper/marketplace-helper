import { getAuthStatus } from "../services/mlAuth.js";
import { listSkus } from "../services/productService.js";

export async function showMedir(req, res) {
  const userId = req.user.id;
  const [status, skus] = await Promise.all([getAuthStatus(userId), listSkus(userId)]);

  res.render("medir", {
    title: "Medição",
    authenticated: status.authenticated,
    skus,
  });
}
