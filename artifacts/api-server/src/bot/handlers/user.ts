import TelegramBot from "node-telegram-bot-api";
import { eq, and, isNull } from "drizzle-orm";
import { db, schema } from "../db";
import { mainKeyboard, cabinetKeyboard } from "../keyboards";
import { getUserState, setUserState, clearUserState } from "../state";
import { getSetting } from "../settings";
import { logger } from "../../lib/logger";
import { createInvoice } from "../../services/platega";

export async function ensureUser(msg: TelegramBot.Message) {
  const userId = msg.from!.id;
  await db.insert(schema.usersTable).values({
    id: userId,
    username: msg.from!.username ?? null,
    firstName: msg.from!.first_name ?? null,
    lastName: msg.from!.last_name ?? null,
  }).onConflictDoNothing();
  const rows = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, userId)).limit(1);
  return rows[0];
}

async function sendInviteLink(bot: TelegramBot, chatId: number, groupChatId: number) {
  try {
    const inviteLink = await bot.createChatInviteLink(groupChatId, {
      member_limit: 1,
      expire_date: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
    });
    await bot.sendMessage(
      chatId,
      `🔗 <b>Одноразовая ссылка на приватную группу с файлами:</b>\n\n${inviteLink.invite_link}\n\n<i>⚠️ Ссылка действует 24 часа и только для одного человека. Не передавайте её другим.</i>`,
      { parse_mode: "HTML" }
    );
  } catch (err) {
    logger.error({ err, groupChatId }, "Failed to create invite link");
  }
}

export async function handleStart(bot: TelegramBot, msg: TelegramBot.Message) {
  const user = await ensureUser(msg);
  if (user?.isBanned) {
    await bot.sendMessage(msg.chat.id, "❌ Вы заблокированы в этом боте.");
    return;
  }
  await bot.sendMessage(
    msg.chat.id,
    `👋 Привет, <b>${msg.from!.first_name}</b>!\n\nДобро пожаловать в магазин игровых ключей. Используйте меню ниже.`,
    { parse_mode: "HTML", reply_markup: mainKeyboard }
  );
}

export async function handleCatalog(bot: TelegramBot, msg: TelegramBot.Message) {
  const categories = await db.select().from(schema.categoriesTable);
  if (categories.length === 0) {
    await bot.sendMessage(msg.chat.id, "📭 Каталог пока пуст. Загляните позже!", { reply_markup: mainKeyboard });
    return;
  }
  const buttons: TelegramBot.InlineKeyboardButton[][] = categories.map((c) => [
    { text: c.name, callback_data: `cat_${c.id}` },
  ]);
  await bot.sendMessage(msg.chat.id, "🕹 <b>Выберите вашу игру:</b>", {
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: buttons },
  });
}

export async function handleCategoryCallback(bot: TelegramBot, query: TelegramBot.CallbackQuery, catId: number) {
  const category = await db.select().from(schema.categoriesTable).where(eq(schema.categoriesTable.id, catId)).limit(1);
  if (!category[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Категория не найдена" });
    return;
  }

  const products = await db.select().from(schema.productsTable).where(eq(schema.productsTable.categoryId, catId));
  if (products.length === 0) {
    await bot.answerCallbackQuery(query.id, { text: "Нет товаров в этой категории" });
    await bot.sendMessage(query.message!.chat.id, `📭 В категории <b>${category[0].name}</b> пока нет товаров.`, { parse_mode: "HTML" });
    return;
  }

  const buttons: TelegramBot.InlineKeyboardButton[][] = products.map((p) => [
    { text: p.name, callback_data: `prod_${p.id}` },
  ]);
  buttons.push([{ text: "🔙 Назад к категориям", callback_data: "back_catalog" }]);

  await bot.editMessageText(`📂 <b>${category[0].name}</b>\n\nВыберите товар:`, {
    chat_id: query.message!.chat.id,
    message_id: query.message!.message_id,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: buttons },
  });
  await bot.answerCallbackQuery(query.id);
}

export async function handleProductCallback(bot: TelegramBot, query: TelegramBot.CallbackQuery, prodId: number) {
  const product = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
  if (!product[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Товар не найден" });
    return;
  }

  const p = product[0];
  const tiers = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.productId, prodId));

  if (tiers.length > 0) {
    const tierRows = await Promise.all(
      tiers.map(async (t) => {
        const available = await db
          .select()
          .from(schema.keysTable)
          .where(and(eq(schema.keysTable.tierId, t.id), eq(schema.keysTable.isSold, false)));
        return { tier: t, count: available.length };
      })
    );

    const header =
      `🕹 <b>${p.name}</b>\n\n` +
      (p.description ? `📝 ${p.description}\n\n` : "") +
      `💎 <b>Выберите тариф:</b>`;

    const buttons: TelegramBot.InlineKeyboardButton[][] = tierRows.map(({ tier, count }) => [
      {
        text: `${tier.name} — ${tier.price}₽ ${count > 0 ? `(${count} шт.)` : "❌ нет"}`,
        callback_data: count > 0 ? `tier_${tier.id}` : `tier_empty_${tier.id}`,
      },
    ]);
    buttons.push([{ text: "🔙 Назад", callback_data: `cat_${p.categoryId}` }]);

    await bot.editMessageText(header, {
      chat_id: query.message!.chat.id,
      message_id: query.message!.message_id,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: buttons },
    });
  } else {
    const availableKeys = await db
      .select()
      .from(schema.keysTable)
      .where(and(eq(schema.keysTable.productId, prodId), eq(schema.keysTable.isSold, false), isNull(schema.keysTable.tierId)));

    const count = availableKeys.length;
    const text =
      `🕹 <b>${p.name}</b>\n\n` +
      (p.description ? `📝 ${p.description}\n\n` : "") +
      `💰 Цена: <b>${p.price}₽</b>\n` +
      `🔑 Доступно ключей: <b>${count}</b>`;

    const buttons: TelegramBot.InlineKeyboardButton[][] = [];
    if (count > 0) {
      buttons.push([{ text: "🛒 Купить", callback_data: `buy_${prodId}` }]);
    }
    buttons.push([{ text: "🔙 Назад", callback_data: `cat_${p.categoryId}` }]);

    await bot.editMessageText(text, {
      chat_id: query.message!.chat.id,
      message_id: query.message!.message_id,
      parse_mode: "HTML",
      reply_markup: { inline_keyboard: buttons },
    });
  }

  await bot.answerCallbackQuery(query.id);
}

export async function handleTierCallback(bot: TelegramBot, query: TelegramBot.CallbackQuery, tierId: number) {
  if (query.data?.startsWith("tier_empty_")) {
    await bot.answerCallbackQuery(query.id, { text: "❌ Ключи для этого тарифа закончились", show_alert: true });
    return;
  }

  const tier = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.id, tierId)).limit(1);
  if (!tier[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Тариф не найден" });
    return;
  }

  const product = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, tier[0].productId)).limit(1);
  const available = await db
    .select()
    .from(schema.keysTable)
    .where(and(eq(schema.keysTable.tierId, tierId), eq(schema.keysTable.isSold, false)));

  const t = tier[0];
  const count = available.length;
  const text =
    `🕹 <b>${product[0]?.name ?? ""}</b>\n` +
    `💎 Тариф: <b>${t.name}</b>\n\n` +
    `💰 Цена: <b>${t.price}₽</b>\n` +
    `🔑 Доступно ключей: <b>${count}</b>`;

  const buttons: TelegramBot.InlineKeyboardButton[][] = [];
  if (count > 0) {
    buttons.push([{ text: `🛒 Купить — ${t.price}₽`, callback_data: `buy_tier_${tierId}` }]);
  }
  buttons.push([{ text: "🔙 Назад к тарифам", callback_data: `prod_${t.productId}` }]);

  await bot.editMessageText(text, {
    chat_id: query.message!.chat.id,
    message_id: query.message!.message_id,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: buttons },
  });
  await bot.answerCallbackQuery(query.id);
}

export async function handleBuyTierCallback(bot: TelegramBot, query: TelegramBot.CallbackQuery, tierId: number) {
  const userId = query.from.id;
  const chatId = query.message!.chat.id;

  const tier = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.id, tierId)).limit(1);
  if (!tier[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Тариф не найден" });
    return;
  }

  const product = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, tier[0].productId)).limit(1);
  const user = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, userId)).limit(1);

  if (!user[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Пользователь не найден" });
    return;
  }

  if (user[0].balance < tier[0].price) {
    await bot.answerCallbackQuery(query.id, { text: "❌ Недостаточно средств!" });
    await bot.sendMessage(
      chatId,
      `💸 Недостаточно средств!\n\nВаш баланс: <b>${user[0].balance}₽</b>\nЦена тарифа: <b>${tier[0].price}₽</b>\n\nПополните баланс в разделе «💎 Мой кабинет».`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const availableKey = await db
    .select()
    .from(schema.keysTable)
    .where(and(eq(schema.keysTable.tierId, tierId), eq(schema.keysTable.isSold, false)))
    .limit(1);

  if (!availableKey[0]) {
    await bot.answerCallbackQuery(query.id, { text: "❌ Ключи закончились!" });
    return;
  }

  await db.update(schema.keysTable)
    .set({ isSold: true, soldTo: userId, soldAt: new Date() })
    .where(eq(schema.keysTable.id, availableKey[0].id));

  const newBalance = user[0].balance - tier[0].price;
  await db.update(schema.usersTable)
    .set({ balance: newBalance })
    .where(eq(schema.usersTable.id, userId));

  await db.insert(schema.purchasesTable).values({
    userId,
    productId: tier[0].productId,
    keyValue: availableKey[0].keyValue,
    pricePaid: tier[0].price,
  });

  await bot.answerCallbackQuery(query.id, { text: "✅ Покупка успешна!" });
  await bot.sendMessage(
    chatId,
    `✅ <b>Покупка успешна!</b>\n\n🕹 ${product[0]?.name ?? ""}\n💎 Тариф: ${tier[0].name}\n\n🔑 Ваш ключ:\n<code>${availableKey[0].keyValue}</code>\n\n💰 Остаток баланса: <b>${newBalance}₽</b>`,
    { parse_mode: "HTML", reply_markup: mainKeyboard }
  );

  const groupChatId = tier[0].groupChatId ?? product[0]?.groupChatId ?? null;
  if (groupChatId) {
    await sendInviteLink(bot, chatId, groupChatId);
  }
}

export async function handleBuyCallback(bot: TelegramBot, query: TelegramBot.CallbackQuery, prodId: number) {
  const userId = query.from.id;
  const chatId = query.message!.chat.id;

  const product = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
  if (!product[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Товар не найден" });
    return;
  }

  const user = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, userId)).limit(1);
  if (!user[0]) {
    await bot.answerCallbackQuery(query.id, { text: "Пользователь не найден" });
    return;
  }

  if (user[0].balance < product[0].price) {
    await bot.answerCallbackQuery(query.id, { text: "❌ Недостаточно средств!" });
    await bot.sendMessage(
      chatId,
      `💸 Недостаточно средств!\n\nВаш баланс: <b>${user[0].balance}₽</b>\nЦена: <b>${product[0].price}₽</b>\n\nПополните баланс в разделе «💎 Мой кабинет».`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const availableKey = await db
    .select()
    .from(schema.keysTable)
    .where(and(eq(schema.keysTable.productId, prodId), eq(schema.keysTable.isSold, false), isNull(schema.keysTable.tierId)))
    .limit(1);

  if (!availableKey[0]) {
    await bot.answerCallbackQuery(query.id, { text: "❌ Ключи закончились!" });
    return;
  }

  await db.update(schema.keysTable)
    .set({ isSold: true, soldTo: userId, soldAt: new Date() })
    .where(eq(schema.keysTable.id, availableKey[0].id));

  const newBalance = user[0].balance - product[0].price;
  await db.update(schema.usersTable)
    .set({ balance: newBalance })
    .where(eq(schema.usersTable.id, userId));

  await db.insert(schema.purchasesTable).values({
    userId,
    productId: prodId,
    keyValue: availableKey[0].keyValue,
    pricePaid: product[0].price,
  });

  await bot.answerCallbackQuery(query.id, { text: "✅ Покупка успешна!" });
  await bot.sendMessage(
    chatId,
    `✅ <b>Покупка успешна!</b>\n\n🕹 ${product[0].name}\n\n🔑 Ваш ключ:\n<code>${availableKey[0].keyValue}</code>\n\n💰 Остаток баланса: <b>${newBalance}₽</b>`,
    { parse_mode: "HTML", reply_markup: mainKeyboard }
  );

  if (product[0].groupChatId) {
    await sendInviteLink(bot, chatId, product[0].groupChatId);
  }
}

export async function handleCabinet(bot: TelegramBot, msg: TelegramBot.Message) {
  const userId = msg.from!.id;
  const user = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, userId)).limit(1);
  if (!user[0]) return;

  const u = user[0];
  await bot.sendMessage(
    msg.chat.id,
    `💎 <b>Мой кабинет</b>\n\n🆔 ID: <code>${u.id}</code>\n💰 Баланс: <b>${u.balance}₽</b>`,
    { parse_mode: "HTML", reply_markup: cabinetKeyboard }
  );
}

export async function handlePurchases(bot: TelegramBot, query: TelegramBot.CallbackQuery) {
  const userId = query.from.id;
  await bot.answerCallbackQuery(query.id);

  const purchases = await db
    .select()
    .from(schema.purchasesTable)
    .where(eq(schema.purchasesTable.userId, userId));

  if (purchases.length === 0) {
    await bot.sendMessage(query.message!.chat.id, "🛍️ У вас пока нет покупок.");
    return;
  }

  const lines = purchases.map(
    (p, i) => `${i + 1}. 🕹 Продукт #${p.productId}\n🔑 <code>${p.keyValue}</code>\n💰 ${p.pricePaid}₽`
  );

  const chunks: string[] = [];
  let current = `🛍️ <b>Ваши покупки (${purchases.length}):</b>\n\n`;
  for (const line of lines) {
    if ((current + line + "\n\n").length > 4000) {
      chunks.push(current);
      current = "";
    }
    current += line + "\n\n";
  }
  if (current) chunks.push(current);

  for (const chunk of chunks) {
    await bot.sendMessage(query.message!.chat.id, chunk, { parse_mode: "HTML" });
  }
}

export async function handleTopupStart(bot: TelegramBot, query: TelegramBot.CallbackQuery) {
  await bot.answerCallbackQuery(query.id);
  setUserState(query.from.id, "topup_wait_amount");
  await bot.sendMessage(
    query.message!.chat.id,
    `💳 <b>Пополнение баланса</b>\n\nВведите сумму в рублях (минимум 10₽):`,
    { parse_mode: "HTML" }
  );
}

export async function handleTopupAmount(bot: TelegramBot, msg: TelegramBot.Message) {
  const userId = msg.from!.id;
  const amount = parseInt(msg.text ?? "", 10);

  if (isNaN(amount) || amount < 10) {
    await bot.sendMessage(msg.chat.id, "⚠️ Введите сумму не менее 10₽:");
    return;
  }

  clearUserState(userId);

  const result = await createInvoice(amount, userId);
  if (!result.ok) {
    await bot.sendMessage(msg.chat.id, `❌ ${result.error}`, { reply_markup: mainKeyboard });
    return;
  }

  await db.insert(schema.paymentsTable).values({
    userId,
    transactionId: result.transactionId,
    amount,
    status: "PENDING",
  });

  await bot.sendMessage(
    msg.chat.id,
    `💳 <b>Счёт на оплату создан</b>\n\n💰 Сумма: <b>${amount}₽</b>\n\nНажмите кнопку ниже для оплаты:`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [{ text: `💳 Оплатить ${amount}₽`, url: result.paymentUrl }],
          [{ text: "🔙 Назад", callback_data: "back_main" }],
        ],
      },
    }
  );
}

export async function handlePromoStart(bot: TelegramBot, query: TelegramBot.CallbackQuery) {
  await bot.answerCallbackQuery(query.id);
  setUserState(query.from.id, "promo_wait_code");
  await bot.sendMessage(
    query.message!.chat.id,
    `🎁 <b>Активация промокода</b>\n\nВведите код промокода:`,
    { parse_mode: "HTML" }
  );
}

export async function handlePromoActivate(bot: TelegramBot, msg: TelegramBot.Message, text: string | undefined) {
  const userId = msg.from!.id;
  clearUserState(userId);

  const code = (text ?? "").trim().toUpperCase();
  if (!code) {
    await bot.sendMessage(msg.chat.id, "❌ Введите код промокода.", { reply_markup: mainKeyboard });
    return;
  }

  const promo = await db
    .select()
    .from(schema.promocodesTable)
    .where(eq(schema.promocodesTable.code, code))
    .limit(1);

  if (!promo[0] || !promo[0].isActive || promo[0].usesLeft <= 0) {
    await bot.sendMessage(msg.chat.id, "❌ Промокод недействителен или уже использован.", { reply_markup: mainKeyboard });
    return;
  }

  const user = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, userId)).limit(1);
  if (!user[0]) return;

  const newBalance = user[0].balance + promo[0].amount;
  await db.update(schema.usersTable).set({ balance: newBalance }).where(eq(schema.usersTable.id, userId));

  const newUsesLeft = promo[0].usesLeft - 1;
  await db.update(schema.promocodesTable)
    .set({ usesLeft: newUsesLeft, isActive: newUsesLeft > 0 })
    .where(eq(schema.promocodesTable.id, promo[0].id));

  await bot.sendMessage(
    msg.chat.id,
    `✅ Промокод активирован!\n💰 На ваш баланс зачислено <b>${promo[0].amount}₽</b>\nТекущий баланс: <b>${newBalance}₽</b>`,
    { parse_mode: "HTML", reply_markup: mainKeyboard }
  );

  logger.info({ userId, code, amount: promo[0].amount }, "Promo code activated");
}
