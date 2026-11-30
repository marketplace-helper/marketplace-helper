import { getAuthStatus } from "../services/mlAuth.js";
import { listSkus } from "../services/productService.js";

export async function showFrete(req, res, next) {
  try {
    const userId = req.user.id;
    const [status, skus] = await Promise.all([getAuthStatus(userId), listSkus(userId)]);
    res.render("frete", {
      title: "Calculadora de Frete",
      authenticated: status.authenticated,
      skus,
    });
  } catch (error) {
    next(error);
  }
}
