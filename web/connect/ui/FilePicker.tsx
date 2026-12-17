// A file-pick button: a kit `Button` that opens a file input the kit keeps out of sight, so the
// browser's own "Choose File" control is never drawn. A chosen file is handed to `onPick` once;
// the input is cleared so the same file can be picked again. With `multiple` the whole choice is
// handed to `onPickMany` once, and with `directory` the input picks a folder and gives its files.

import { FileButton } from '@mantine/core';
import { useRef } from 'react';

import { Button, type ButtonVariant } from './Button';

export function FilePicker(props: {
  id: string;
  label: string;
  accept: string;
  onPick?: (file: File) => void;
  /** Takes the whole choice when the picker allows several files or a folder. */
  onPickMany?: (files: File[]) => void;
  multiple?: boolean;
  directory?: boolean;
  variant?: ButtonVariant;
  size?: 'sm';
  /** Draws the button but offers no choice, for a browser not allowed to send. */
  disabled?: boolean;
}) {
  const { variant = 'secondary' } = props;
  const reset = useRef<() => void>(null);
  const several = props.multiple === true || props.directory === true;
  const inputProps = {
    id: props.id,
    'aria-label': props.label,
    ...(props.directory ? { webkitdirectory: '' } : {}),
  };
  const draw = (buttonProps: object) => (
    <Button
      {...buttonProps}
      id={`${props.id}-choose`}
      variant={variant}
      {...(props.size ? { size: props.size } : {})}
      {...(props.disabled ? { disabled: true } : {})}
    >
      {props.label}
    </Button>
  );
  if (several) {
    return (
      <FileButton
        multiple
        {...(props.directory ? {} : { accept: props.accept })}
        resetRef={reset}
        inputProps={inputProps}
        onChange={(files) => {
          if (files.length === 0) return;
          props.onPickMany?.(files);
          reset.current?.();
        }}
      >
        {draw}
      </FileButton>
    );
  }
  return (
    <FileButton
      accept={props.accept}
      resetRef={reset}
      inputProps={inputProps}
      onChange={(file) => {
        if (!file) return;
        props.onPick?.(file);
        reset.current?.();
      }}
    >
      {draw}
    </FileButton>
  );
}
