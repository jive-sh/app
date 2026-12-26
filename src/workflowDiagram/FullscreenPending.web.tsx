import { Option } from "effect";
import { useLayoutEffect } from "react";
import { useElementRef } from "../elementRef";
import { useAppearance } from "../theme";
import { Spinner } from "../theme/tamagui";

/** Keeps the window filled between one fullscreen diagram and the next, while the next one loads. */
export function FullscreenPending(_props: { readonly address: string }) {
  const { palette } = useAppearance();
  const dialog = useElementRef<HTMLDialogElement>();
  useLayoutEffect(() => {
    const maybeDialog = dialog.getElement();
    if (Option.isSome(maybeDialog)) maybeDialog.value.showModal();
  }, [dialog]);
  return (
    <dialog
      ref={dialog.attach}
      aria-label="Loading workflow"
      onCancel={(event) => event.preventDefault()}
      style={{
        position: "fixed",
        inset: 0,
        margin: 0,
        padding: 0,
        border: 0,
        width: "100%",
        maxWidth: "none",
        height: "100dvh",
        maxHeight: "none",
        display: "grid",
        placeItems: "center",
        background: palette.background,
      }}
    >
      <Spinner color="color" />
    </dialog>
  );
}
