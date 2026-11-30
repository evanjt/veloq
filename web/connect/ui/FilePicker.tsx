// A file-pick button: a kit `Button` that opens a file input the kit keeps out of sight, so the
// browser's own "Choose File" control is never drawn. A chosen file is handed to `onPick` once;
// the input is cleared so the same file can be picked again.

import { FileButton } from '@mantine/core';
import { useRef } from 'react';

import { Button, type ButtonVariant } from './Button';

export function FilePicker(props: {
  id: string;
  label: string;
  accept: string;
  onPick: (file: File) => void;
  variant?: ButtonVariant;
}) {
  const { variant = 'secondary' } = props;
  const reset = useRef<() => void>(null);
  return (
    <FileButton
      accept={props.accept}
      resetRef={reset}
      inputProps={{ id: props.id, 'aria-label': props.label }}
      onChange={(file) => {
        if (!file) return;
        props.onPick(file);
        reset.current?.();
      }}
    >
      {(buttonProps) => (
        <Button {...buttonProps} id={`${props.id}-choose`} variant={variant}>
          {props.label}
        </Button>
      )}
    </FileButton>
  );
}
