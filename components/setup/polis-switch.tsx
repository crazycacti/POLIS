"use client";

export function PolisSwitch(props: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  "aria-label"?: string;
  insideLabel?: boolean;
}) {
  const Wrapper = props.insideLabel ? "span" : "label";
  return (
    <Wrapper className={`polis-switch ${props.disabled ? "polis-switch--disabled" : ""}`}>
      <input
        aria-label={props["aria-label"]}
        checked={props.checked}
        className="peer sr-only"
        disabled={props.disabled}
        onChange={(e) => {
          props.onChange(e.target.checked);
          e.target.focus({ preventScroll: true });
        }}
        role="switch"
        type="checkbox"
      />
      <span className="polis-switch-track" />
    </Wrapper>
  );
}
