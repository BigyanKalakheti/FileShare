"use client";
import { customAlphabet, nanoid } from "nanoid";
import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { io } from "socket.io-client";
import { Socket } from "socket.io-client/debug";

const SocketContext = createContext<any>({});

export const useSocket = () => {
  const socket: {
    socket: Socket;
    userId: any;
    SocketId: any;
    setSocketId: any;
    peerState: any;
    setpeerState: any;
    der_Key: CryptoKey | null;
    setDer_Key: (key: CryptoKey | null) => void;
    peerPublicKey: string | null; // Added peerPublicKey
    setPeerPublicKey: (key: string | null) => void; // Setter for peerPublicKey
  } = useContext(SocketContext);
  return socket;
};

export const SocketProvider = ({ children }: { children: React.ReactNode }) => {
  const socket = useMemo(() => {
    return io(String(process.env.NEXT_PUBLIC_SOCKET_SERVER_URL), {
      transports: ["polling"],
      autoConnect: false,
    });
  }, []);
  useEffect(() => {
    socket.connect();
    return () => {
      socket.disconnect();
    };
  }, [socket]);
  const [peerState, setpeerState] = useState<any>();
  const [SocketId, setSocketId] = useState<any>(socket);
  const [der_Key, setDer_Key] = useState<CryptoKey | null>(null);
  const [peerPublicKey, setPeerPublicKey] = useState<string | null>(null);
  const userId = useMemo(() => {
    return nanoid(10);
  }, []);
  return (
    <SocketContext.Provider
      value={{
        socket,
        userId,
        SocketId,
        setSocketId,
        peerState,
        setpeerState,
        peerPublicKey,
        setPeerPublicKey,
        der_Key,
        setDer_Key,
      }}
    >
      {children}
    </SocketContext.Provider>
  );
};
