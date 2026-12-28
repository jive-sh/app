import { Option } from "effect";
import { useState } from "react";
import { Linking, Platform } from "react-native";
import { userError } from "../problem";
import { ErrorText, Text } from "../theme/components";
import { feedbackText } from "./splitFeedbackText";

export function FeedbackText({ text }: { readonly text: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <>
      <Text>
        {feedbackText(text).map(({ text, maybeHref }, index) =>
          Option.match(maybeHref, {
            onNone: () => text,
            onSome: (href) =>
              Platform.OS === "web" ? (
                <Text key={index} render={<a href={href} target="_blank" rel="noopener noreferrer" />} textDecorationLine="underline">
                  {text}
                </Text>
              ) : (
                <Text
                  key={index}
                  role="link"
                  textDecorationLine="underline"
                  onPress={() => {
                    setFailed(false);
                    Linking.openURL(href).catch(() => setFailed(true));
                  }}
                >
                  {text}
                </Text>
              ),
          }),
        )}
      </Text>
      {failed && (
        <ErrorText mt="0" text="left">
          {userError("Couldn’t open that link.", "Your device couldn’t open the link in a browser.", "Try again or copy the link into your browser.")}
        </ErrorText>
      )}
    </>
  );
}
