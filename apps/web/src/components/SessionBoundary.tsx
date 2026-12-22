import { Component, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { friendlyError } from "../lib/friendlyErrors";
import { setLoginNotice } from "../lib/loginNotice";

const SESSION_ENDED = new Set(["UNAUTHENTICATED", "NOT_LOGGED_IN"]);

type Props = { path: string; onSessionEnded: () => void; children: ReactNode };
type State = { error: unknown; failed: boolean };

class Boundary extends Component<Props, State> {
  override state: State = { error: null, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  override componentDidCatch(error: unknown) {
    if (isSessionEnded(error)) this.props.onSessionEnded();
  }

  override componentDidUpdate(previous: Props) {
    if (this.state.failed && previous.path !== this.props.path) {
      this.setState({ error: null, failed: false });
    }
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    if (isSessionEnded(this.state.error)) return null;
    throw this.state.error;
  }
}

function isSessionEnded(error: unknown): boolean {
  return SESSION_ENDED.has(friendlyError(error).code ?? "");
}

/**
 * A sessão pode acabar com a tela aberta (prazo vencido ou encerrada pelo celular, #31). As
 * consultas da tela falham nessa hora: volta ao login em vez de deixar a página em branco.
 */
export function SessionBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <Boundary
      path={location.pathname}
      onSessionEnded={() => {
        setLoginNotice("Sua sessão terminou. Entre de novo.");
        void navigate("/login", {
          replace: true,
          state: { from: `${location.pathname}${location.search}` },
        });
      }}
    >
      {children}
    </Boundary>
  );
}
