import TelegramBot from "node-telegram-bot-api";
import { logger } from "../lib/logger";
import { mainKeyboard } from "./keyboards";
import { getSetting } from "./settings";
import {
  ensureUser,
  handleStart,
  handleCatalog,
  handleCategoryCallback,
  handleProductCallback,
  handleTierCallback,
  handleBuyTierCallback,
  handleBuyCallback,
  handleCabinet,
  handlePurchases,
  handleTopupStart,
  handleTopupAmount,
  handlePromoStart,
  handlePromoActivate,
} from "./handlers/user";
import { handleAdminPanel, handleAdminCallback, handleAdminMessage } from "./handlers/admin";
import { handleSupportStart, handleSupportMessage, handleAdminSupportReply } from "./handlers/support";
import { getUserState } from "./state";
import { registerBot } from "../routes/platega-webhook";

export function startBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    logger.error("TELEGRAM_BOT_TOKEN is not set");
    return;
  }

  const bot = new TelegramBot(token, { polling: true });

  registerBot(bot);

  bot.on("polling_error", (err) => {
    logger.error({ err }, "Telegram polling error");
  });

  bot.onText(/\/start/, async (msg) => {
    try {
      await handleStart(bot, msg);
    } catch (err) {
      logger.error({ err }, "Error in /start");
    }
  });

  bot.onText(/\/admin/, async (msg) => {
    try {
      await handleAdminPanel(bot, msg);
    } catch (err) {
      logger.error({ err }, "Error in /admin");
    }
  });

  bot.on("message", async (msg) => {
    if (!msg.text || msg.text.startsWith("/")) return;
    const userId = msg.from?.id;
    if (!userId) return;

    try {
      const handledAsSupport = await handleAdminSupportReply(bot, msg);
      if (handledAsSupport) return;

      const user = await ensureUser(msg);
      if (user?.isBanned) {
        await bot.sendMessage(msg.chat.id, "❌ Вы заблокированы.");
        return;
      }

      const handledByAdmin = await handleAdminMessage(bot, msg);
      if (handledByAdmin) return;

      const userState = getUserState(userId);

      if (userState.step === "promo_wait_code") {
        await handlePromoActivate(bot, msg, msg.text);
        return;
      }

      if (userState.step === "topup_wait_amount") {
        await handleTopupAmount(bot, msg);
        return;
      }

      if (userState.step === "support_wait_message") {
        await handleSupportMessage(bot, msg);
        return;
      }

      switch (msg.text) {
        case "🕹 Каталог":
          await handleCatalog(bot, msg);
          break;
        case "📡 Новости": {
          const [n1, n2] = await Promise.all([getSetting("news_link_1"), getSetting("news_link_2")]);
          await bot.sendMessage(
            msg.chat.id,
            `📡 <b>Наши каналы с новостями:</b>\n\n📢 Основной канал:\n${n1}\n\n📢 Резервный канал:\n${n2}`,
            { parse_mode: "HTML", reply_markup: mainKeyboard }
          );
          break;
        }
        case "💫 Отзывы": {
          const link = await getSetting("reviews_link");
          await bot.sendMessage(
            msg.chat.id,
            `💫 <b>Отзывы наших клиентов:</b>\n\n${link}`,
            { parse_mode: "HTML", reply_markup: mainKeyboard }
          );
          break;
        }
        case "📖 Как купить": {
          const link = await getSetting("howto_link");
          await bot.sendMessage(
            msg.chat.id,
            `📖 <b>Как купить:</b>\n\nПодробная инструкция по покупке:\n${link}`,
            { parse_mode: "HTML", reply_markup: mainKeyboard }
          );
          break;
        }
        case "💎 Мой кабинет":
          await handleCabinet(bot, msg);
          break;
        case "🎧 Поддержка":
          await handleSupportStart(bot, msg);
          break;
        default:
          await bot.sendMessage(msg.chat.id, "Используйте кнопки меню ниже 👇", { reply_markup: mainKeyboard });
      }
    } catch (err) {
      logger.error({ err }, "Error handling message");
    }
  });

  bot.on("callback_query", async (query) => {
    if (!query.data) return;
    const data = query.data;

    try {
      if (data.startsWith("admin_")) {
        await handleAdminCallback(bot, query);
        return;
      }

      if (data.startsWith("cat_")) {
        const catId = parseInt(data.replace("cat_", ""), 10);
        await handleCategoryCallback(bot, query, catId);
        return;
      }

      if (data.startsWith("prod_")) {
        const prodId = parseInt(data.replace("prod_", ""), 10);
        await handleProductCallback(bot, query, prodId);
        return;
      }

      if (data.startsWith("tier_empty_")) {
        await handleTierCallback(bot, query, 0);
        return;
      }

      if (data.startsWith("tier_")) {
        const tierId = parseInt(data.replace("tier_", ""), 10);
        await handleTierCallback(bot, query, tierId);
        return;
      }

      if (data.startsWith("buy_tier_")) {
        const tierId = parseInt(data.replace("buy_tier_", ""), 10);
        await handleBuyTierCallback(bot, query, tierId);
        return;
      }

      if (data.startsWith("buy_")) {
        const prodId = parseInt(data.replace("buy_", ""), 10);
        await handleBuyCallback(bot, query, prodId);
        return;
      }

      switch (data) {
        case "back_catalog":
          await handleCatalog(bot, { ...query.message!, from: query.from });
          await bot.answerCallbackQuery(query.id);
          break;
        case "cabinet_purchases":
          await handlePurchases(bot, query);
          break;
        case "cabinet_topup":
          await handleTopupStart(bot, query);
          break;
        case "cabinet_promo":
          await handlePromoStart(bot, query);
          break;
        case "back_main":
          await bot.answerCallbackQuery(query.id);
          await bot.sendMessage(query.message!.chat.id, "Главное меню 👇", { reply_markup: mainKeyboard });
          break;
        default:
          await bot.answerCallbackQuery(query.id);
      }
    } catch (err) {
      logger.error({ err }, "Error handling callback query");
      try {
        await bot.answerCallbackQuery(query.id, { text: "Произошла ошибка" });
      } catch {}
    }
  });

  logger.info("Telegram bot started");
  return bot;
}
