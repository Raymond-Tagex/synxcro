export function Wordmark({ size = 22 }: { size?: number }) {
  return (
    <span className="wordmark" style={{ fontSize: size }}>
      SYN<span className="x">x</span>CRO
    </span>
  );
}
