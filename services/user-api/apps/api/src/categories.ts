import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
} from "@nestjs/common";
import type { PoolClient } from "pg";
import {
  incomeCategories,
  expenseCategories,
  defaultColors,
  categoryResult,
  saveCategories,
  type CategoryInput,
} from "@cundangqi/contracts";
import { Database } from "./db";
import { validated } from "./auth-common";
import { Failure, type ApiRequest } from "./http";
import { owned, event, writeCalendar } from "./business";
const defaults = {
  income: [...incomeCategories, "线下商演补贴"],
  expense: expenseCategories,
};
type Kind = keyof typeof defaults;
type Row = {
  id: string;
  name: string;
  enabled: boolean;
  kind: Kind;
  builtin: string | null;
};
async function catalog(tx: PoolClient, user: string) {
  const preference = (
    await tx.query(
      "SELECT revision,color FROM user_category_settings WHERE user_id=$1",
      [user],
    )
  ).rows[0];
  const rows = (
    await tx.query<Row>(
      "SELECT id,kind,name,archived_at IS NULL AS enabled,builtin FROM accounting_categories WHERE user_id=$1 ORDER BY position,id",
      [user],
    )
  ).rows;
  function byKind(kind: Kind) {
    const saved = rows.filter((r) => r.kind === kind);
    const system: readonly string[] = defaults[kind];
    if (!preference) {
      for (const name of system) {
        const current = saved.find((r) => r.name === name);
        if (current) current.builtin = name;
        else
          saved.push({
            kind,
            name,
            id: kind + ":" + name,
            enabled: name !== "线下商演补贴",
            builtin: name,
          });
      }
    }
    return saved;
  }
  return {
    revision: preference?.revision ?? null,
    color: preference?.color ?? defaultColors,
    income: byKind("income"),
    expense: byKind("expense"),
  };
}
async function result(tx: PoolClient, user: string) {
  const { income, expense, ...rest } = await catalog(tx, user);
  const project = ({ id, name, enabled }: Row) => ({ id, name, enabled });
  const history = await tx.query(
    "SELECT DISTINCT category FROM transactions WHERE user_id=$1 ORDER BY category",
    [user],
  );
  return categoryResult.shape.data.parse({
    ...rest,
    income: income.map(project),
    expense: expense.map(project),
    history: history.rows.map((r) => r.category),
  });
}
async function save(tx: PoolClient, user: string, input: CategoryInput) {
  const old = await catalog(tx, user);
  if (old.revision !== input.revision)
    throw new Failure(409, "STALE_CATEGORIES", "分类已更新，请重新加载");
  for (const kind of ["income", "expense"] as const) {
    const previous = new Map(old[kind].map((r) => [r.id, r]));
    const rows = input[kind].map((r) => {
      const prior = r.id ? previous.get(r.id) : undefined;
      if (r.id && !prior)
        throw new Failure(400, "VALIDATION_ERROR", "分类不存在或重复");
      if (r.id) previous.delete(r.id);
      const system: readonly string[] = defaults[kind];
      if (system.includes(r.name) && prior?.builtin !== r.name)
        throw new Failure(400, "VALIDATION_ERROR", "系统分类名称不可替代");
      return { ...r, builtin: prior?.builtin ?? null };
    });
    if (previous.size)
      throw new Failure(400, "VALIDATION_ERROR", "不可移除已有分类");
    // Temporarily disambiguate names during a swap. No transaction history is rewritten.
    await tx.query(
      "UPDATE accounting_categories SET name=gen_random_uuid()::text WHERE user_id=$1 AND kind=$2",
      [user, kind],
    );
    for (const [position, row] of rows.entries()) {
      const args = [user, kind, row.name, position, row.enabled, row.builtin];
      if (!row.id || row.id.startsWith(kind + ":")) {
        await tx.query(
          `INSERT INTO accounting_categories(user_id,kind,name,position,archived_at,builtin)
    VALUES($1,$2,$3,$4,CASE WHEN $5::boolean THEN NULL ELSE now() END,$6)`,
          args,
        );
      } else {
        await tx.query(
          `UPDATE accounting_categories SET name=$3,position=$4,
    archived_at=CASE WHEN $5::boolean THEN NULL ELSE coalesce(archived_at,now()) END,builtin=$6
    WHERE user_id=$1 AND kind=$2 AND id=$7`,
          [...args, row.id],
        );
      }
    }
  }
  await tx.query(
    `INSERT INTO user_category_settings(user_id,color) VALUES($1,$2)
 ON CONFLICT(user_id) DO UPDATE SET color=excluded.color,revision=gen_random_uuid(),updated_at=clock_timestamp()`,
    [user, input.color],
  );
}
@Controller("client/accounting/categories")
export class CategoriesController {
  constructor(@Inject(Database) private readonly db: Database) {}
  @Get()
  get(@Req() req: ApiRequest) {
    return owned(this.db, req, async (tx, user) => {
      await tx.query(
        "SELECT pg_advisory_xact_lock_shared(hashtextextended($1,23))",
        [user],
      );
      return result(tx, user);
    });
  }
  @Post()
  @HttpCode(200)
  update(@Req() req: ApiRequest, @Body() raw: unknown) {
    const body = validated(saveCategories, raw);
    return owned(this.db, req, async (tx, user) => {
      await writeCalendar(tx, req, user, body, async () => {
        await save(tx, user, body);
        await event(tx, user, user, "categories.updated", req);
        return true;
      });
      return result(tx, user);
    });
  }
}
