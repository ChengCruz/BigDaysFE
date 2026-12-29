import { isDecoration, type Entry } from "./decorLibrary";
export function Piece({ kind }: { kind: string }) {
  const seq = (n: number, f: (index: number) => React.ReactNode) =>
    Array.from({ length: n }, (_, i) => <g key={i}>{f(i)}</g>);
  const leaves = (size = 1) => (
    <g transform={"scale(" + size + ")"}>
      {seq(16, (i) => (
        <path
          transform={"rotate(" + i * 137 + ") scale(" + (1 - i * 0.029) + ")"}
          d="M0 2 Q-21 -23 1 -49 Q19 -18 0 2"
          stroke="#fffbeb"
          strokeWidth="1"
          fill={["#718d72", "#a6af82", "#496e59", "#89a98b"][i % 4]}
        />
      ))}
    </g>
  );
  const rose = (x: number, y: number, r: number, c: string) => (
    <g transform={"translate(" + x + " " + y + ") scale(" + r + ")"}>
      {seq(6, (i) => (
        <circle transform={"rotate(" + 60 * i + ")"} cy="-6" r="7" fill={c} stroke="#ffeedb" strokeWidth="1" />
      ))}
      <circle r="6" fill={c} />
      <circle r="3" fill="#cc9150" />
    </g>
  );
  const bouquet = (
    <>
      {leaves()}{" "}
      {seq(7, (i) =>
        rose(
          23 * Math.sin((i * 6.28) / 7),
          23 * Math.cos((i * 6.28) / 7),
          0.96,
          ["#d98488", "#ffdfc8", "#f6b9ad", "#fff9e7"][i % 4],
        ),
      )}
      {rose(0, 0, 1.18, "#c56675")}
    </>
  );
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      width="100%"
      height="100%"
      style={{ pointerEvents: "none", overflow: "visible" }}
    >
      <g transform="translate(50 50)">
        {kind === "blooms" ? (
          bouquet
        ) : kind === "arch" ? (
          <>
            <path
              d="M-40 45V-2 A40 40 0 0 1 40 -2V45 M-35 45V-2 A35 35 0 0 1 35 -2V45"
              fill="none"
              stroke="#bb905a"
              strokeWidth="2"
            />
            {seq(7, (i) => (
              <g
                transform={
                  "translate(" + (-38 + (5 * i * i) / 3) + " " + (2 - 42 * Math.sin(i * 0.36)) + ") scale(.23 .34)"
                }
              >
                {bouquet}
              </g>
            ))}
            <g transform="translate(38 27) scale(.26 .42)">{bouquet}</g>
            <path d="M-49 46h23M26 46h23" stroke="#916338" strokeWidth="4" />
          </>
        ) : kind === "palm" ? (
          <>
            <circle r="26" fill="#ae7146" />
            {leaves()}
            {leaves(0.68)}
          </>
        ) : kind === "light" ? (
          <>
            {seq(12, (i) => (
              <path d="M0 -30v-17" transform={"rotate(" + i * 30 + ")"} stroke="#ce9f57" strokeWidth="3" />
            ))}
            <circle r="31" fill="#ffebae" stroke="#ae7539" strokeWidth="3" />
            <circle r="21" fill="#fffddd" />
            <circle r="11" fill="#f3bb55" />
          </>
        ) : kind === "candles" ? (
          <>
            {seq(3, (i) => (
              <g transform={"translate(" + [-22, 18, 3][i] + " " + [12, 17, -19][i] + ")"}>
                <circle r="22" fill="#ffe4b6" stroke="#bf9659" strokeWidth="2" />
                <circle r="18" fill="#fffdf1" />
                <path d="M0 8Q-13 4 1 -14Q13 5 0 8" fill="#e9a53d" />
              </g>
            ))}
          </>
        ) : kind === "tulips" ? (
          <>
            {leaves(0.88)}
            {seq(5, (i) => (
              <path
                transform={"rotate(" + 72 * i + ")"}
                d="M0 -7 Q-17 -11 -13 -39L-5 -33L0 -44L6 -33L13 -39Q16 -11 0 -7"
                stroke="#fff1e5"
                fill={i % 2 ? "#cf7077" : "#f29b8f"}
              />
            ))}
          </>
        ) : kind === "balloons" ? (
          <>
            {seq(5, (i) => (
              <g>
                <path stroke="#9c785c" d={"M0 48 L" + [-26, 25, 0, -17, 16][i] + " " + [-12, -12, -28, 9, 8][i]} />
                <ellipse
                  rx="19"
                  ry="21"
                  cx={[-26, 25, 0, -17, 16][i]}
                  cy={[-12, -12, -28, 9, 8][i]}
                  stroke="#fff6ea"
                  fill={["#e7b67e", "#bc6472", "#ecb7ac", "#d98488", "#f8d5af"][i]}
                />
              </g>
            ))}
          </>
        ) : kind === "disco" ? (
          <>
            <circle r="44" fill="#b6b7cf" stroke="#85819e" strokeWidth="2" />
            {seq(9, (i) => {
              const x = (i - 4) * 9,
                y = Math.sqrt(1936 - x * x);
              return (
                <path
                  stroke="#faf7ff"
                  strokeWidth="2"
                  fill="none"
                  d={"M" + x + " " + -y + "Q" + x * 1.4 + " 0 " + x + " " + y + "M" + -y + " " + x + "H" + y}
                />
              );
            })}
            <path d="M-13 -41L-6 -22L10 -17L-6 -12L-13 6L-19 -12L-37 -17L-19 -22Z" fill="white" />
          </>
        ) : kind === "sign" ? (
          <>
            <rect x="-46" y="-38" width="92" height="76" rx="8" fill="#fffaf1" stroke="#be9059" strokeWidth="2" />
            <text textAnchor="middle" fontFamily="Georgia" fontSize="17" fontStyle="italic" fill="#88534b" y="10">
              Welcome
            </text>
            <g transform="translate(0 -30) scale(.19 .3)">{bouquet}</g>
          </>
        ) : null}
      </g>
    </svg>
  );
}
export function Sample({ row }: { row: Entry }) {
  return isDecoration(row) ? (
    <Piece kind={row[0]} />
  ) : (
    <div data-object={row[0]} className={"venue " + row[0]}>
      {row[0] === "stage" ? "A & W · STAGE" : row[0] === "danceFloor" ? "DANCE FLOOR" : ""}
    </div>
  );
}
