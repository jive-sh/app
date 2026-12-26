import { Text } from "../theme/components";
import { XStack } from "../theme/tamagui";

export type FeedbackVote = 1 | 0 | -1;

export function FeedbackVotes({
  score,
  ownVote,
  pending,
  onVote,
}: {
  readonly score: number;
  readonly ownVote: FeedbackVote;
  readonly pending: boolean;
  readonly onVote: (vote: FeedbackVote) => void;
}) {
  const choices = [
    { vote: 1 as const, label: "Upvote", symbol: "↑" },
    { vote: -1 as const, label: "Downvote", symbol: "↓" },
  ];
  return (
    <XStack items="center" gap="2" role="group" aria-label="Votes">
      {choices.map(({ vote, label, symbol }, index) => {
        const selected = ownVote === vote;
        return (
          <XStack key={vote} items="center" gap="2">
            {index > 0 && <Text aria-label={"Score " + score}>{score}</Text>}
            <XStack
              role="button"
              tabIndex={0}
              aria-label={label}
              aria-pressed={selected}
              aria-disabled={pending}
              onPress={() => {
                if (!pending) onVote(selected ? 0 : vote);
              }}
              minW={42}
              minH={42}
              items="center"
              justify="center"
              rounded={4}
              cursor="pointer"
              bg={selected ? "primary-background" : "transparent"}
            >
              <Text color={selected ? "primary-color" : "color"} fontSize={17}>
                {symbol}
              </Text>
            </XStack>
          </XStack>
        );
      })}
    </XStack>
  );
}
