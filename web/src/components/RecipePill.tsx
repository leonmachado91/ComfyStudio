import { Bookmark, BookmarkPlus, Pencil, RefreshCw, Search, Star, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { GenerationRecipe, StudioApp } from "../types";

interface RecipePillProps {
  app: StudioApp;
  appsById: Record<string, StudioApp>;
  recipes: GenerationRecipe[];
  appliedRecipeId: string | null;
  isDirty: boolean;
  open: boolean;
  onToggleOpen: () => void;
  onClose: () => void;
  onApply: (recipe: GenerationRecipe) => void;
  onSaveNew: () => void;
  onUpdateApplied: (recipe: GenerationRecipe) => void;
  onEditRecipe: (recipe: GenerationRecipe) => void;
  onToggleFavorite: (recipe: GenerationRecipe) => void;
  onDeleteRecipe: (recipe: GenerationRecipe) => void;
}

export function RecipePill({
  app,
  appsById,
  recipes,
  appliedRecipeId,
  isDirty,
  open,
  onToggleOpen,
  onClose,
  onApply,
  onSaveNew,
  onUpdateApplied,
  onEditRecipe,
  onToggleFavorite,
  onDeleteRecipe,
}: RecipePillProps) {
  const [query, setQuery] = useState("");
  const targetFamily = (app.model_family?.trim() || app.id).toLowerCase();

  const compatible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = recipes
      .filter((r) => r.sourceAppId === app.id || r.modelFamily.toLowerCase() === targetFamily)
      .map((r) => ({
        ...r,
        matchKind: (r.sourceAppId === app.id ? "exact" : "family") as "exact" | "family",
      }));
    const filtered = q
      ? list.filter((r) =>
          `${r.name} ${r.description} ${r.loras.map((l) => l.name).join(" ")}`
            .toLowerCase()
            .includes(q),
        )
      : list;
    filtered.sort((a, b) => {
      if (a.matchKind !== b.matchKind) return a.matchKind === "exact" ? -1 : 1;
      if (a.favorite !== b.favorite) return a.favorite ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });
    return filtered;
  }, [recipes, app.id, targetFamily, query]);

  const appliedRecipe = useMemo(
    () => (appliedRecipeId ? recipes.find((r) => r.id === appliedRecipeId) ?? null : null),
    [recipes, appliedRecipeId],
  );

  return (
    <>
      {open && (
        <div className="popover surface pop-recipes" role="dialog" aria-label="Receitas de criação">
          <div className="pop-h">
            <span className="pop-h-left">
              <Bookmark size={13} />
              <span>Receitas</span>
            </span>
            <div className="pop-prompts-head-right">
              <span className="l-val">{compatible.length}</span>
              <button
                type="button"
                className="pop-link-btn"
                title="Salvar configuração atual como receita"
                aria-label="Salvar configuração atual como receita"
                onClick={() => {
                  onClose();
                  onSaveNew();
                }}
              >
                <BookmarkPlus size={13} />
              </button>
            </div>
          </div>

          {appliedRecipe && isDirty && (
            <button
              type="button"
              className="recipe-dirty-banner"
              onClick={() => onUpdateApplied(appliedRecipe)}
            >
              <RefreshCw size={11} />
              <span>Alterado desde “{appliedRecipe.name}” — atualizar receita</span>
            </button>
          )}

          <div className="search-inline pp-search">
            <Search size={12} />
            <input
              placeholder="Buscar receita ou LoRA…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="pop-scroll pp-list">
            {compatible.map((rec) => {
              const isActive = appliedRecipeId === rec.id;
              const srcApp = appsById[rec.sourceAppId];
              const badgeLabel =
                rec.matchKind === "exact"
                  ? "exata"
                  : srcApp?.variant_label || srcApp?.short_name || rec.sourceAppId;
              return (
                <div
                  key={rec.id}
                  className={`recipe-row ${isActive ? "active" : ""}`}
                >
                  <button
                    type="button"
                    className="recipe-row-main"
                    onClick={() => {
                      onApply(rec);
                      onClose();
                    }}
                    title={rec.description || `Aplicar ${rec.name}`}
                  >
                    <div className="pp-thumb">
                      {rec.coverUrl ? (
                        <img src={rec.coverUrl} alt="" loading="lazy" />
                      ) : (
                        <Bookmark size={13} />
                      )}
                    </div>
                    <div className="l-body">
                      <div className="l-top">
                        <span className="l-title truncate">{rec.name}</span>
                        <span className={`pp-cat-tag ${rec.matchKind === "exact" ? "exact" : ""}`}>
                          {badgeLabel}
                        </span>
                      </div>
                      <span className="pp-row-desc truncate">
                        {rec.loras.length} LoRA{rec.loras.length === 1 ? "" : "s"}
                        {rec.speedProfile ? ` · ${rec.speedProfile}` : ""}
                        {rec.includedSections.prompts && rec.promptPresetIds.length > 0
                          ? ` · ${rec.promptPresetIds.length} preset${rec.promptPresetIds.length === 1 ? "" : "s"}`
                          : ""}
                      </span>
                    </div>
                  </button>
                  <div className="recipe-row-actions">
                    <button
                      type="button"
                      className={`pp-mini-btn ${rec.favorite ? "fav" : ""}`}
                      aria-label={rec.favorite ? "Desfavoritar receita" : "Favoritar receita"}
                      onClick={() => onToggleFavorite(rec)}
                    >
                      <Star size={11} fill={rec.favorite ? "currentColor" : "none"} />
                    </button>
                    <button
                      type="button"
                      className="pp-mini-btn"
                      aria-label={`Editar ${rec.name}`}
                      onClick={() => {
                        onClose();
                        onEditRecipe(rec);
                      }}
                    >
                      <Pencil size={11} />
                    </button>
                    <button
                      type="button"
                      className="pp-mini-btn danger"
                      aria-label={`Excluir ${rec.name}`}
                      onClick={() => onDeleteRecipe(rec)}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                </div>
              );
            })}
            {compatible.length === 0 && (
              <div className="recipe-empty">
                <span>Nenhuma receita nesta família ainda.</span>
                <button
                  type="button"
                  className="pill pill-sm"
                  onClick={() => {
                    onClose();
                    onSaveNew();
                  }}
                >
                  <BookmarkPlus size={12} />
                  <span>Salvar config atual</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {appliedRecipe ? (
        <button
          type="button"
          className={`pill recipe-pill has-active ${isDirty ? "is-dirty" : ""} ${open ? "active" : ""}`}
          onClick={onToggleOpen}
          title={
            isDirty
              ? `Receita "${appliedRecipe.name}" (modificada)`
              : `Receita ativa: ${appliedRecipe.name}`
          }
          aria-label="Receitas ativas"
        >
          {appliedRecipe.coverUrl ? (
            <span className="prompt-pill-thumb">
              <img src={appliedRecipe.coverUrl} alt="" />
            </span>
          ) : (
            <Bookmark size={12} />
          )}
          <span className="prompt-pill-label">{appliedRecipe.name}</span>
          {isDirty && <span className="recipe-dirty-dot" aria-hidden="true" />}
        </button>
      ) : (
        <button
          type="button"
          className={`pill-ic ${open ? "active" : ""}`}
          onClick={onToggleOpen}
          title="Receitas salvas"
          aria-label="Receitas de criação"
        >
          <Bookmark size={14} />
        </button>
      )}
    </>
  );
}
