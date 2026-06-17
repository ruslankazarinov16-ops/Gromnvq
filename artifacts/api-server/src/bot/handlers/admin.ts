import TelegramBot from "node-telegram-bot-api";
import { eq, and } from "drizzle-orm";
import { db, schema } from "../db";
import { adminKeyboard } from "../keyboards";
import { getAdminState, setAdminState, clearAdminState } from "../state";
import { getSetting, setSetting } from "../settings";
import { logger } from "../../lib/logger";

const SUPER_ADMIN_ID = 7085601013;

export async function isAdmin(userId: number): Promise<boolean> {
  if (userId === SUPER_ADMIN_ID) return true;
  const user = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, userId)).limit(1);
  return user[0]?.isAdmin === true;
}

export async function handleAdminPanel(bot: TelegramBot, msg: TelegramBot.Message) {
  const userId = msg.from!.id;
  if (!(await isAdmin(userId))) {
    await bot.sendMessage(msg.chat.id, "⛔️ У вас нет доступа к панели администратора.");
    return;
  }
  await bot.sendMessage(msg.chat.id, "⚙️ <b>Панель администратора</b>\n\nВыберите действие:", {
    parse_mode: "HTML",
    reply_markup: adminKeyboard,
  });
}

export async function handleAdminCallback(bot: TelegramBot, query: TelegramBot.CallbackQuery) {
  const userId = query.from.id;
  if (!(await isAdmin(userId))) {
    await bot.answerCallbackQuery(query.id, { text: "⛔️ Нет доступа" });
    return;
  }

  const data = query.data!;
  const chatId = query.message!.chat.id;

  if (data === "admin_noop") {
    await bot.answerCallbackQuery(query.id);
    return;
  }

  await bot.answerCallbackQuery(query.id);

  switch (data) {

    // ─── Добавление ──────────────────────────────────────────────────────────

    case "admin_add_admin":
      setAdminState(userId, "add_admin_wait_id");
      await bot.sendMessage(chatId, "👑 Введите Telegram ID пользователя, которому хотите выдать права администратора:");
      break;

    case "admin_add_category":
      setAdminState(userId, "add_category_wait_name");
      await bot.sendMessage(chatId, "➕ Введите название новой категории (игры):");
      break;

    case "admin_add_product": {
      const cats = await db.select().from(schema.categoriesTable);
      if (cats.length === 0) {
        await bot.sendMessage(chatId, "⚠️ Сначала создайте хотя бы одну категорию.");
        return;
      }
      const list = cats.map((c) => `${c.id}: ${c.name}`).join("\n");
      setAdminState(userId, "add_product_wait_category");
      await bot.sendMessage(chatId, `🕹 Доступные категории:\n${list}\n\nВведите ID категории:`);
      break;
    }

    case "admin_add_tier": {
      const prods = await db.select().from(schema.productsTable);
      if (prods.length === 0) {
        await bot.sendMessage(chatId, "⚠️ Сначала создайте хотя бы один продукт.");
        return;
      }
      const list = prods.map((p) => `${p.id}: ${p.name}`).join("\n");
      setAdminState(userId, "add_tier_wait_product");
      await bot.sendMessage(chatId, `💎 <b>Добавить тариф</b>\n\nДоступные продукты:\n${list}\n\nВведите ID продукта:`, { parse_mode: "HTML" });
      break;
    }

    case "admin_add_key": {
      const prods = await db.select().from(schema.productsTable);
      if (prods.length === 0) {
        await bot.sendMessage(chatId, "⚠️ Сначала создайте хотя бы один продукт.");
        return;
      }
      const list = prods.map((p) => `${p.id}: ${p.name}`).join("\n");
      setAdminState(userId, "add_key_wait_product");
      await bot.sendMessage(chatId, `🔑 Доступные продукты:\n${list}\n\nВведите ID продукта:`);
      break;
    }

    case "admin_ban_user":
      setAdminState(userId, "ban_user_wait_id");
      await bot.sendMessage(chatId, "🚫 Введите Telegram ID пользователя для блокировки/разблокировки:");
      break;

    case "admin_create_promo":
      setAdminState(userId, "create_promo_wait_code");
      await bot.sendMessage(chatId, "🎁 Введите код промокода (например: SALE2024):");
      break;

    case "admin_list_promos": {
      const promos = await db.select().from(schema.promocodesTable);
      if (promos.length === 0) {
        await bot.sendMessage(chatId, "📋 Промокодов нет.");
        return;
      }
      const lines = promos.map(
        (p) => `🎁 <code>${p.code}</code> — ${p.amount}₽ | Осталось: ${p.usesLeft} | ${p.isActive ? "✅ Активен" : "❌ Неактивен"}`
      );
      await bot.sendMessage(chatId, `📋 <b>Промокоды:</b>\n\n${lines.join("\n")}`, { parse_mode: "HTML" });
      break;
    }

    case "admin_list_users": {
      const users = await db.select().from(schema.usersTable);
      if (users.length === 0) {
        await bot.sendMessage(chatId, "👥 Пользователей нет.");
        return;
      }
      const lines = users.map(
        (u) => `👤 ID: <code>${u.id}</code> | ${u.username ? "@" + u.username : u.firstName ?? "—"} | 💰${u.balance}₽${u.isBanned ? " | 🚫" : ""}${u.isAdmin ? " | 👑" : ""}`
      );
      const chunks: string[] = [];
      let current = `👥 <b>Пользователи (${users.length}):</b>\n\n`;
      for (const line of lines) {
        if ((current + line + "\n").length > 4000) {
          chunks.push(current);
          current = "";
        }
        current += line + "\n";
      }
      if (current) chunks.push(current);
      for (const chunk of chunks) {
        await bot.sendMessage(chatId, chunk, { parse_mode: "HTML" });
      }
      break;
    }

    case "admin_broadcast":
      setAdminState(userId, "broadcast_wait_message");
      await bot.sendMessage(chatId, "📢 Введите текст рассылки (поддерживается HTML):");
      break;

    // ─── Удаление ────────────────────────────────────────────────────────────

    case "admin_del_category": {
      const cats = await db.select().from(schema.categoriesTable);
      if (cats.length === 0) {
        await bot.sendMessage(chatId, "📂 Категорий нет.");
        return;
      }
      const list = cats.map((c) => `${c.id}: ${c.name}`).join("\n");
      setAdminState(userId, "del_category_wait_id");
      await bot.sendMessage(
        chatId,
        `🗑 <b>Удалить категорию</b>\n\nДоступные категории:\n${list}\n\n⚠️ <b>Внимание:</b> вместе с категорией удалятся все её продукты, тарифы и непроданные ключи.\n\nВведите ID категории:`,
        { parse_mode: "HTML" }
      );
      break;
    }

    case "admin_del_tier": {
      const prods = await db.select().from(schema.productsTable);
      if (prods.length === 0) {
        await bot.sendMessage(chatId, "🕹 Продуктов нет.");
        return;
      }
      const list = prods.map((p) => `${p.id}: ${p.name}`).join("\n");
      setAdminState(userId, "del_tier_wait_product");
      await bot.sendMessage(
        chatId,
        `🗑 <b>Удалить тариф</b>\n\nДоступные продукты:\n${list}\n\n⚠️ Вместе с тарифом удалятся все его непроданные ключи.\n\nВведите ID продукта:`,
        { parse_mode: "HTML" }
      );
      break;
    }

    case "admin_del_keys": {
      const prods = await db.select().from(schema.productsTable);
      if (prods.length === 0) {
        await bot.sendMessage(chatId, "🕹 Продуктов нет.");
        return;
      }
      const list = prods.map((p) => `${p.id}: ${p.name}`).join("\n");
      setAdminState(userId, "del_keys_wait_product");
      await bot.sendMessage(chatId, `🗑 <b>Удалить ключи</b>\n\nДоступные продукты:\n${list}\n\nВведите ID продукта:`, { parse_mode: "HTML" });
      break;
    }

    // ─── Настройки ───────────────────────────────────────────────────────────

    case "admin_edit_links": {
      const [n1, n2, reviews, howto] = await Promise.all([
        getSetting("news_link_1"),
        getSetting("news_link_2"),
        getSetting("reviews_link"),
        getSetting("howto_link"),
      ]);
      await bot.sendMessage(
        chatId,
        `✏️ <b>Текущие ссылки:</b>\n\n📡 Новости (осн.): ${n1}\n📡 Новости (рез.): ${n2}\n💫 Отзывы: ${reviews}\n📖 Как купить: ${howto}\n\nВыберите ссылку для изменения:`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [{ text: "📡 Новости (основной)", callback_data: "admin_edit_link_n1" }],
              [{ text: "📡 Новости (резервный)", callback_data: "admin_edit_link_n2" }],
              [{ text: "💫 Отзывы", callback_data: "admin_edit_link_reviews" }],
              [{ text: "📖 Как купить", callback_data: "admin_edit_link_howto" }],
            ],
          },
        }
      );
      break;
    }

    case "admin_edit_link_n1":
      setAdminState(userId, "edit_links_wait_value", { key: "news_link_1", label: "Новости (основной)" });
      await bot.sendMessage(chatId, "📡 Введите новую ссылку для <b>Новости (основной)</b>:", { parse_mode: "HTML" });
      break;

    case "admin_edit_link_n2":
      setAdminState(userId, "edit_links_wait_value", { key: "news_link_2", label: "Новости (резервный)" });
      await bot.sendMessage(chatId, "📡 Введите новую ссылку для <b>Новости (резервный)</b>:", { parse_mode: "HTML" });
      break;

    case "admin_edit_link_reviews":
      setAdminState(userId, "edit_links_wait_value", { key: "reviews_link", label: "Отзывы" });
      await bot.sendMessage(chatId, "💫 Введите новую ссылку для <b>Отзывы</b>:", { parse_mode: "HTML" });
      break;

    case "admin_edit_link_howto":
      setAdminState(userId, "edit_links_wait_value", { key: "howto_link", label: "Как купить" });
      await bot.sendMessage(chatId, "📖 Введите новую ссылку для <b>Как купить</b>:", { parse_mode: "HTML" });
      break;

    case "admin_set_product_group": {
      const prods = await db.select().from(schema.productsTable);
      if (prods.length === 0) {
        await bot.sendMessage(chatId, "🕹 Продуктов нет.");
        return;
      }
      const list = prods
        .map((p) => `${p.id}: ${p.name}${p.groupChatId ? ` (группа: <code>${p.groupChatId}</code>)` : ""}`)
        .join("\n");
      setAdminState(userId, "set_product_group_wait_id");
      await bot.sendMessage(
        chatId,
        `🔗 <b>Привязать группу к продукту</b>\n\nПродукты:\n${list}\n\nВведите ID продукта:\n\n<i>💡 Бот должен быть администратором в приватной группе. Chat ID обычно выглядит как -100xxxxxxxxxx.</i>`,
        { parse_mode: "HTML" }
      );
      break;
    }

    case "admin_set_tier_group": {
      const prods = await db.select().from(schema.productsTable);
      if (prods.length === 0) {
        await bot.sendMessage(chatId, "🕹 Продуктов нет.");
        return;
      }
      const list = prods.map((p) => `${p.id}: ${p.name}`).join("\n");
      setAdminState(userId, "set_tier_group_wait_product");
      await bot.sendMessage(
        chatId,
        `🔗 <b>Привязать группу к тарифу</b>\n\nПродукты:\n${list}\n\nВведите ID продукта:`,
        { parse_mode: "HTML" }
      );
      break;
    }

    default:
      break;
  }
}

export async function handleAdminMessage(bot: TelegramBot, msg: TelegramBot.Message): Promise<boolean> {
  const userId = msg.from!.id;
  if (!(await isAdmin(userId))) return false;

  const state = getAdminState(userId);
  if (state.step === "idle") return false;

  const text = msg.text ?? "";
  const chatId = msg.chat.id;

  switch (state.step) {

    // ─── Добавление ──────────────────────────────────────────────────────────

    case "add_admin_wait_id": {
      const targetId = parseInt(text.trim(), 10);
      if (isNaN(targetId)) {
        await bot.sendMessage(chatId, "⚠️ Неверный ID. Введите числовой Telegram ID:");
        return true;
      }
      const existing = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, targetId)).limit(1);
      if (!existing[0]) {
        await bot.sendMessage(chatId, "⚠️ Пользователь не найден. Он должен сначала написать боту.");
        clearAdminState(userId);
        return true;
      }
      await db.update(schema.usersTable).set({ isAdmin: true }).where(eq(schema.usersTable.id, targetId));
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Пользователь <code>${targetId}</code> назначен администратором.`, { parse_mode: "HTML" });
      return true;
    }

    case "add_category_wait_name":
      setAdminState(userId, "add_category_wait_desc", { name: text });
      await bot.sendMessage(chatId, "📝 Введите описание категории (или «-» чтобы пропустить):");
      return true;

    case "add_category_wait_desc": {
      const name = state.data.name as string;
      const desc = text === "-" ? null : text;
      await db.insert(schema.categoriesTable).values({ name, description: desc });
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Категория <b>${name}</b> создана.`, { parse_mode: "HTML" });
      return true;
    }

    case "add_product_wait_category": {
      const catId = parseInt(text.trim(), 10);
      if (isNaN(catId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID:");
        return true;
      }
      const cat = await db.select().from(schema.categoriesTable).where(eq(schema.categoriesTable.id, catId)).limit(1);
      if (!cat[0]) {
        await bot.sendMessage(chatId, "⚠️ Категория не найдена. Введите правильный ID:");
        return true;
      }
      setAdminState(userId, "add_product_wait_name", { categoryId: catId, categoryName: cat[0].name });
      await bot.sendMessage(chatId, `📝 Введите название продукта для категории <b>${cat[0].name}</b>:`, { parse_mode: "HTML" });
      return true;
    }

    case "add_product_wait_name":
      setAdminState(userId, "add_product_wait_desc", { ...state.data, name: text });
      await bot.sendMessage(chatId, "📝 Введите описание продукта (или «-» чтобы пропустить):");
      return true;

    case "add_product_wait_desc":
      setAdminState(userId, "add_product_wait_price", { ...state.data, description: text === "-" ? "" : text });
      await bot.sendMessage(chatId, "💰 Введите цену продукта в рублях:");
      return true;

    case "add_product_wait_price": {
      const price = parseInt(text.trim(), 10);
      if (isNaN(price) || price <= 0) {
        await bot.sendMessage(chatId, "⚠️ Введите корректную цену:");
        return true;
      }
      const { categoryId, name, description } = state.data;
      await db.insert(schema.productsTable).values({
        categoryId: categoryId as number,
        name: name as string,
        description: description ? (description as string) : null,
        price,
      });
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Продукт <b>${name}</b> создан за ${price}₽.`, { parse_mode: "HTML" });
      return true;
    }

    case "add_tier_wait_product": {
      const prodId = parseInt(text.trim(), 10);
      if (isNaN(prodId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID продукта:");
        return true;
      }
      const prod = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
      if (!prod[0]) {
        await bot.sendMessage(chatId, "⚠️ Продукт не найден.");
        clearAdminState(userId);
        return true;
      }
      setAdminState(userId, "add_tier_wait_name", { productId: prodId, productName: prod[0].name });
      await bot.sendMessage(chatId, `💎 Введите название тарифа для <b>${prod[0].name}</b>:`, { parse_mode: "HTML" });
      return true;
    }

    case "add_tier_wait_name":
      setAdminState(userId, "add_tier_wait_price", { ...state.data, tierName: text });
      await bot.sendMessage(chatId, "💰 Введите цену тарифа в рублях:");
      return true;

    case "add_tier_wait_price": {
      const price = parseInt(text.trim(), 10);
      if (isNaN(price) || price <= 0) {
        await bot.sendMessage(chatId, "⚠️ Введите корректную цену:");
        return true;
      }
      const { productId, productName, tierName } = state.data;
      await db.insert(schema.tiersTable).values({
        productId: productId as number,
        name: tierName as string,
        price,
      });
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Тариф <b>${tierName}</b> (${price}₽) добавлен к продукту <b>${productName}</b>.`, { parse_mode: "HTML" });
      return true;
    }

    case "add_key_wait_product": {
      const prodId = parseInt(text.trim(), 10);
      if (isNaN(prodId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID продукта:");
        return true;
      }
      const prod = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
      if (!prod[0]) {
        await bot.sendMessage(chatId, "⚠️ Продукт не найден.");
        clearAdminState(userId);
        return true;
      }
      const tiers = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.productId, prodId));
      if (tiers.length > 0) {
        const list = tiers.map((t) => `${t.id}: ${t.name} (${t.price}₽)`).join("\n");
        setAdminState(userId, "add_key_wait_tier", { productId: prodId, productName: prod[0].name });
        await bot.sendMessage(chatId, `🔑 Тарифы для <b>${prod[0].name}</b>:\n${list}\n\nВведите ID тарифа (или 0 для продукта без тарифа):`, { parse_mode: "HTML" });
      } else {
        setAdminState(userId, "add_key_wait_value", { productId: prodId, productName: prod[0].name, tierId: 0 });
        await bot.sendMessage(chatId, `🔑 Введите ключи для <b>${prod[0].name}</b> (каждый с новой строки):`, { parse_mode: "HTML" });
      }
      return true;
    }

    case "add_key_wait_tier": {
      const tierId = parseInt(text.trim(), 10);
      if (isNaN(tierId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID тарифа:");
        return true;
      }
      let tierName = "";
      if (tierId > 0) {
        const tier = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.id, tierId)).limit(1);
        if (!tier[0]) {
          await bot.sendMessage(chatId, "⚠️ Тариф не найден.");
          clearAdminState(userId);
          return true;
        }
        tierName = tier[0].name;
      }
      setAdminState(userId, "add_key_wait_value", { ...state.data, tierId, tierName });
      await bot.sendMessage(chatId, "🔑 Введите ключи (каждый с новой строки):");
      return true;
    }

    case "add_key_wait_value": {
      const { productId, productName, tierId, tierName } = state.data;
      const prodId = productId as number;
      const keys = text.split("\n").map((k) => k.trim()).filter(Boolean);
      if (keys.length === 0) {
        await bot.sendMessage(chatId, "⚠️ Ключи не найдены. Введите хотя бы один ключ:");
        return true;
      }
      for (const key of keys) {
        await db.insert(schema.keysTable).values({
          productId: prodId,
          tierId: (tierId as number) > 0 ? (tierId as number) : null,
          keyValue: key,
        });
      }
      clearAdminState(userId);
      const target = tierName ? `тарифа <b>${tierName}</b>` : `продукта <b>${productName}</b>`;
      await bot.sendMessage(chatId, `✅ Добавлено <b>${keys.length}</b> ключ(ей) для ${target}.`, { parse_mode: "HTML" });
      return true;
    }

    case "ban_user_wait_id": {
      const targetId = parseInt(text.trim(), 10);
      if (isNaN(targetId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID:");
        return true;
      }
      const existing = await db.select().from(schema.usersTable).where(eq(schema.usersTable.id, targetId)).limit(1);
      if (!existing[0]) {
        await bot.sendMessage(chatId, "⚠️ Пользователь не найден.");
        clearAdminState(userId);
        return true;
      }
      const newBanStatus = !existing[0].isBanned;
      await db.update(schema.usersTable).set({ isBanned: newBanStatus }).where(eq(schema.usersTable.id, targetId));
      clearAdminState(userId);
      await bot.sendMessage(
        chatId,
        newBanStatus
          ? `🚫 Пользователь <code>${targetId}</code> заблокирован.`
          : `✅ Пользователь <code>${targetId}</code> разблокирован.`,
        { parse_mode: "HTML" }
      );
      return true;
    }

    case "create_promo_wait_code":
      setAdminState(userId, "create_promo_wait_amount", { code: text.trim().toUpperCase() });
      await bot.sendMessage(chatId, "💰 Введите сумму в рублях, которую даёт промокод:");
      return true;

    case "create_promo_wait_amount": {
      const amount = parseInt(text.trim(), 10);
      if (isNaN(amount) || amount <= 0) {
        await bot.sendMessage(chatId, "⚠️ Введите корректную сумму:");
        return true;
      }
      setAdminState(userId, "create_promo_wait_uses", { ...state.data, amount });
      await bot.sendMessage(chatId, "🔢 Сколько раз можно использовать промокод? (введите число):");
      return true;
    }

    case "create_promo_wait_uses": {
      const uses = parseInt(text.trim(), 10);
      if (isNaN(uses) || uses <= 0) {
        await bot.sendMessage(chatId, "⚠️ Введите корректное число:");
        return true;
      }
      const { code, amount } = state.data;
      try {
        await db.insert(schema.promocodesTable).values({
          code: code as string,
          amount: amount as number,
          usesLeft: uses,
          isActive: true,
        });
        clearAdminState(userId);
        await bot.sendMessage(
          chatId,
          `✅ Промокод <code>${code}</code> создан!\n💰 Сумма: ${amount}₽\n🔢 Использований: ${uses}`,
          { parse_mode: "HTML" }
        );
      } catch {
        clearAdminState(userId);
        await bot.sendMessage(chatId, "⚠️ Промокод с таким кодом уже существует.");
      }
      return true;
    }

    case "broadcast_wait_message": {
      clearAdminState(userId);
      const users = await db.select().from(schema.usersTable).where(eq(schema.usersTable.isBanned, false));
      let sent = 0;
      let failed = 0;
      for (const user of users) {
        try {
          await bot.sendMessage(user.id, text, { parse_mode: "HTML" });
          sent++;
        } catch {
          failed++;
        }
      }
      await bot.sendMessage(chatId, `📢 Рассылка завершена!\n✅ Доставлено: ${sent}\n❌ Ошибок: ${failed}`);
      logger.info({ sent, failed }, "Broadcast completed");
      return true;
    }

    // ─── Удаление ────────────────────────────────────────────────────────────

    case "del_category_wait_id": {
      const catId = parseInt(text.trim(), 10);
      if (isNaN(catId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID:");
        return true;
      }
      const cat = await db.select().from(schema.categoriesTable).where(eq(schema.categoriesTable.id, catId)).limit(1);
      if (!cat[0]) {
        await bot.sendMessage(chatId, "⚠️ Категория не найдена.");
        clearAdminState(userId);
        return true;
      }
      setAdminState(userId, "del_category_wait_confirm", { catId, catName: cat[0].name });
      await bot.sendMessage(
        chatId,
        `🗑 Удалить категорию <b>${cat[0].name}</b>?\n\nВсе продукты, тарифы и непроданные ключи этой категории будут удалены.\n\nВведите <b>ДА</b> для подтверждения:`,
        { parse_mode: "HTML" }
      );
      return true;
    }

    case "del_category_wait_confirm": {
      if (text.trim().toUpperCase() !== "ДА") {
        clearAdminState(userId);
        await bot.sendMessage(chatId, "❌ Удаление отменено.");
        return true;
      }
      const { catId, catName } = state.data;
      const products = await db.select().from(schema.productsTable).where(eq(schema.productsTable.categoryId, catId as number));
      for (const prod of products) {
        const tiers = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.productId, prod.id));
        for (const tier of tiers) {
          await db.delete(schema.keysTable).where(and(eq(schema.keysTable.tierId, tier.id), eq(schema.keysTable.isSold, false)));
        }
        await db.delete(schema.keysTable).where(and(eq(schema.keysTable.productId, prod.id), eq(schema.keysTable.isSold, false)));
        await db.delete(schema.tiersTable).where(eq(schema.tiersTable.productId, prod.id));
        await db.delete(schema.productsTable).where(eq(schema.productsTable.id, prod.id));
      }
      await db.delete(schema.categoriesTable).where(eq(schema.categoriesTable.id, catId as number));
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Категория <b>${catName}</b> и все связанные данные удалены.`, { parse_mode: "HTML" });
      logger.info({ catId, catName }, "Category deleted by admin");
      return true;
    }

    case "del_tier_wait_product": {
      const prodId = parseInt(text.trim(), 10);
      if (isNaN(prodId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID продукта:");
        return true;
      }
      const prod = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
      if (!prod[0]) {
        await bot.sendMessage(chatId, "⚠️ Продукт не найден.");
        clearAdminState(userId);
        return true;
      }
      const tiers = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.productId, prodId));
      if (tiers.length === 0) {
        await bot.sendMessage(chatId, "⚠️ У этого продукта нет тарифов.");
        clearAdminState(userId);
        return true;
      }
      const list = tiers.map((t) => `${t.id}: ${t.name} (${t.price}₽)`).join("\n");
      setAdminState(userId, "del_tier_wait_id", { productId: prodId, productName: prod[0].name });
      await bot.sendMessage(chatId, `💎 Тарифы продукта <b>${prod[0].name}</b>:\n${list}\n\nВведите ID тарифа для удаления:`, { parse_mode: "HTML" });
      return true;
    }

    case "del_tier_wait_id": {
      const tierId = parseInt(text.trim(), 10);
      if (isNaN(tierId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID:");
        return true;
      }
      const tier = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.id, tierId)).limit(1);
      if (!tier[0]) {
        await bot.sendMessage(chatId, "⚠️ Тариф не найден.");
        clearAdminState(userId);
        return true;
      }
      const deletedKeys = await db
        .delete(schema.keysTable)
        .where(and(eq(schema.keysTable.tierId, tierId), eq(schema.keysTable.isSold, false)))
        .returning();
      await db.delete(schema.tiersTable).where(eq(schema.tiersTable.id, tierId));
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Тариф <b>${tier[0].name}</b> удалён.\n🔑 Удалено непроданных ключей: <b>${deletedKeys.length}</b>`, { parse_mode: "HTML" });
      logger.info({ tierId, tierName: tier[0].name, keysDeleted: deletedKeys.length }, "Tier deleted by admin");
      return true;
    }

    case "del_keys_wait_product": {
      const prodId = parseInt(text.trim(), 10);
      if (isNaN(prodId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID продукта:");
        return true;
      }
      const prod = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
      if (!prod[0]) {
        await bot.sendMessage(chatId, "⚠️ Продукт не найден.");
        clearAdminState(userId);
        return true;
      }
      const tiers = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.productId, prodId));
      if (tiers.length > 0) {
        const list = [`0: Все ключи продукта (без привязки к тарифу)`]
          .concat(tiers.map((t) => `${t.id}: ${t.name} (${t.price}₽)`))
          .join("\n");
        setAdminState(userId, "del_keys_wait_tier", { productId: prodId, productName: prod[0].name });
        await bot.sendMessage(chatId, `🔑 Выберите тариф для удаления ключей:\n${list}\n\nВведите ID тарифа (или 0 — удалить все ключи без тарифа):`, { parse_mode: "HTML" });
      } else {
        const deletedKeys = await db
          .delete(schema.keysTable)
          .where(and(eq(schema.keysTable.productId, prodId), eq(schema.keysTable.isSold, false)))
          .returning();
        clearAdminState(userId);
        await bot.sendMessage(chatId, `✅ Удалено <b>${deletedKeys.length}</b> непроданных ключей продукта <b>${prod[0].name}</b>.`, { parse_mode: "HTML" });
        logger.info({ prodId, keysDeleted: deletedKeys.length }, "Keys deleted by admin");
      }
      return true;
    }

    case "del_keys_wait_tier": {
      const { productId, productName } = state.data;
      const tierId = parseInt(text.trim(), 10);
      if (isNaN(tierId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID:");
        return true;
      }
      let deletedKeys;
      let label: string;
      if (tierId === 0) {
        deletedKeys = await db
          .delete(schema.keysTable)
          .where(and(eq(schema.keysTable.productId, productId as number), eq(schema.keysTable.isSold, false)))
          .returning();
        label = `продукта <b>${productName}</b>`;
      } else {
        const tier = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.id, tierId)).limit(1);
        if (!tier[0]) {
          await bot.sendMessage(chatId, "⚠️ Тариф не найден.");
          clearAdminState(userId);
          return true;
        }
        deletedKeys = await db
          .delete(schema.keysTable)
          .where(and(eq(schema.keysTable.tierId, tierId), eq(schema.keysTable.isSold, false)))
          .returning();
        label = `тарифа <b>${tier[0].name}</b>`;
      }
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Удалено <b>${deletedKeys.length}</b> непроданных ключей ${label}.`, { parse_mode: "HTML" });
      logger.info({ productId, tierId, keysDeleted: deletedKeys.length }, "Keys deleted by admin");
      return true;
    }

    // ─── Настройки ───────────────────────────────────────────────────────────

    case "edit_links_wait_value": {
      const { key, label } = state.data;
      const url = text.trim();
      if (!url.startsWith("http")) {
        await bot.sendMessage(chatId, "⚠️ Введите корректную ссылку (должна начинаться с http):");
        return true;
      }
      await setSetting(key as string, url);
      clearAdminState(userId);
      await bot.sendMessage(chatId, `✅ Ссылка «${label}» обновлена:\n${url}`, { parse_mode: "HTML" });
      return true;
    }

    case "set_product_group_wait_id": {
      const prodId = parseInt(text.trim(), 10);
      if (isNaN(prodId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID продукта:");
        return true;
      }
      const prod = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
      if (!prod[0]) {
        await bot.sendMessage(chatId, "⚠️ Продукт не найден.");
        clearAdminState(userId);
        return true;
      }
      setAdminState(userId, "set_product_group_wait_chat", { productId: prodId, productName: prod[0].name });
      await bot.sendMessage(
        chatId,
        `🔗 Введите Chat ID приватной группы для продукта <b>${prod[0].name}</b>:\n\n<i>Узнать Chat ID: добавьте @userinfobot в группу и он покажет ID.\nОбычно выглядит как -100xxxxxxxxxx</i>`,
        { parse_mode: "HTML" }
      );
      return true;
    }

    case "set_product_group_wait_chat": {
      const chatIdRaw = parseInt(text.trim(), 10);
      if (isNaN(chatIdRaw)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой Chat ID:");
        return true;
      }
      const { productId, productName } = state.data;
      await db.update(schema.productsTable)
        .set({ groupChatId: chatIdRaw })
        .where(eq(schema.productsTable.id, productId as number));
      clearAdminState(userId);
      await bot.sendMessage(
        chatId,
        `✅ Приватная группа <code>${chatIdRaw}</code> привязана к продукту <b>${productName}</b>.\n\n🔗 Покупатель будет получать одноразовую ссылку-приглашение после каждой покупки.`,
        { parse_mode: "HTML" }
      );
      logger.info({ productId, groupChatId: chatIdRaw }, "Product group set by admin");
      return true;
    }

    case "set_tier_group_wait_product": {
      const prodId = parseInt(text.trim(), 10);
      if (isNaN(prodId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID продукта:");
        return true;
      }
      const prod = await db.select().from(schema.productsTable).where(eq(schema.productsTable.id, prodId)).limit(1);
      if (!prod[0]) {
        await bot.sendMessage(chatId, "⚠️ Продукт не найден.");
        clearAdminState(userId);
        return true;
      }
      const tiers = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.productId, prodId));
      if (tiers.length === 0) {
        await bot.sendMessage(chatId, "⚠️ У этого продукта нет тарифов.");
        clearAdminState(userId);
        return true;
      }
      const list = tiers
        .map((t) => `${t.id}: ${t.name}${t.groupChatId ? ` (группа: <code>${t.groupChatId}</code>)` : ""}`)
        .join("\n");
      setAdminState(userId, "set_tier_group_wait_tier", { productId: prodId, productName: prod[0].name });
      await bot.sendMessage(chatId, `💎 Тарифы продукта <b>${prod[0].name}</b>:\n${list}\n\nВведите ID тарифа:`, { parse_mode: "HTML" });
      return true;
    }

    case "set_tier_group_wait_tier": {
      const tierId = parseInt(text.trim(), 10);
      if (isNaN(tierId)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой ID тарифа:");
        return true;
      }
      const tier = await db.select().from(schema.tiersTable).where(eq(schema.tiersTable.id, tierId)).limit(1);
      if (!tier[0]) {
        await bot.sendMessage(chatId, "⚠️ Тариф не найден.");
        clearAdminState(userId);
        return true;
      }
      setAdminState(userId, "set_tier_group_wait_chat", { ...state.data, tierId, tierName: tier[0].name });
      await bot.sendMessage(
        chatId,
        `🔗 Введите Chat ID приватной группы для тарифа <b>${tier[0].name}</b>:`,
        { parse_mode: "HTML" }
      );
      return true;
    }

    case "set_tier_group_wait_chat": {
      const chatIdRaw = parseInt(text.trim(), 10);
      if (isNaN(chatIdRaw)) {
        await bot.sendMessage(chatId, "⚠️ Введите числовой Chat ID:");
        return true;
      }
      const { tierId, tierName } = state.data;
      await db.update(schema.tiersTable)
        .set({ groupChatId: chatIdRaw })
        .where(eq(schema.tiersTable.id, tierId as number));
      clearAdminState(userId);
      await bot.sendMessage(
        chatId,
        `✅ Приватная группа <code>${chatIdRaw}</code> привязана к тарифу <b>${tierName}</b>.`,
        { parse_mode: "HTML" }
      );
      logger.info({ tierId, groupChatId: chatIdRaw }, "Tier group set by admin");
      return true;
    }

    default:
      return false;
  }
}
