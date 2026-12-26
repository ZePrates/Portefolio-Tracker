import { createContext, useContext, useEffect, useId, useRef, useState } from "react";

/** `CloseWatcher` (Chrome 126+): o TypeScript ainda não traz o tipo. */
interface CloseWatcherLike {
  onclose: (() => void) | null;
  destroy: () => void;
}
type CloseWatcherCtor = new () => CloseWatcherLike;

/**
 * O gesto ou botão "voltar" do Android fecha o que está por cima (folha, diálogo,
 * menu) em vez de sair da página. Usa o `CloseWatcher` do browser, sem mexer no
 * histórico de navegação; onde não existe, fica o comportamento de sempre.
 */
export function useCloseRequest(open: boolean, onClose: () => void) {
  const handler = useRef(onClose);
  useEffect(() => {
    handler.current = onClose;
  });
  // Um pedido gasta o vigia: se ficar aberto (ex.: há dados por gravar), cria-se outro.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    if (!open) return;
    const Ctor = (window as { CloseWatcher?: CloseWatcherCtor }).CloseWatcher;
    if (!Ctor) return;
    const watcher = new Ctor();
    watcher.onclose = () => {
      setGeneration((g) => g + 1);
      handler.current();
    };
    return () => {
      watcher.onclose = null;
      watcher.destroy();
    };
  }, [open, generation]);
}

/**
 * Para colocar dentro do conteúdo de um menu ou popover do Radix, que só existe
 * enquanto está aberto: o "voltar" chega-lhes como se fosse Escape.
 */
export function CloseOnBack() {
  useCloseRequest(true, () => {
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
  return null;
}

type SetUnsaved = (id: string, unsaved: boolean) => void;

export const UnsavedContext = createContext<SetUnsaved | null>(null);

/**
 * Avisa o `Modal` de que há dados escritos por gravar: tocar fora, Escape, "voltar"
 * ou o X passam a pedir confirmação antes de os deitar fora.
 */
export function useUnsavedChanges(unsaved: boolean) {
  const id = useId();
  const setUnsaved = useContext(UnsavedContext);
  useEffect(() => {
    if (!unsaved || !setUnsaved) return;
    setUnsaved(id, true);
    return () => setUnsaved(id, false);
  }, [id, unsaved, setUnsaved]);
}

/**
 * Devolve o foco a quem abriu o diálogo. O Radix só o faz com um `Trigger`; os diálogos
 * da app abrem por estado e, sem isto, o foco perdia-se no início da página.
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    },
    onCloseAutoFocus: (e: Event) => {
      if (!opener.current?.isConnected) return;
      e.preventDefault();
      opener.current.focus({ preventScroll: true });
    },
  };
}
